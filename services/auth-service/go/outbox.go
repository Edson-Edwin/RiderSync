package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/segmentio/kafka-go"
)

func (q *request) enqueue(topic string, payload object) error {
	text, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	q.queued = true
	return q.exec("INSERT INTO outbox_events(id,topic,payload) VALUES(gen_random_uuid(),$1,$2)", topic, string(text))
}

type event struct{ ID, Topic, Payload string }

const mailTopics = "('otp.requested','password.reset.requested','security.login','account.deleted')"

func (s *service) outbox(ctx context.Context) {
	// Wake immediately on a local commit. Poll for crashed or remote producers.
	for ctx.Err() == nil {
		if err := s.deliverBatch(ctx); err != nil && ctx.Err() == nil {
			log.Printf("outbox unavailable (%T)", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-s.notify:
		case <-time.After(5 * time.Second):
		}
	}
}

func (s *service) deliverBatch(ctx context.Context) error {
	// Use a separate bounded email batch so a broker outage cannot stall sign-ups.
	if s.direct {
		if err := s.batch(ctx, " AND topic IN "+mailTopics, true); err != nil {
			return err
		}
		return s.batch(ctx, " AND topic NOT IN "+mailTopics, false)
	}
	return s.batch(ctx, "", false)
}

func (s *service) batch(ctx context.Context, filter string, direct bool) error {
	rows, err := s.pool.Query(ctx, "SELECT id::text,topic,payload FROM outbox_events WHERE NOT published"+filter+" ORDER BY created_at,id LIMIT 50")
	if err != nil {
		return err
	}
	events, err := pgx.CollectRows(rows, pgx.RowToStructByPos[event])
	if err != nil {
		return err
	}
	for _, e := range events {
		lease := uuid.NewString()
		tag, err := s.pool.Exec(ctx, `UPDATE outbox_events SET lease_id=$2,lease_until=now()+interval '2 minutes'
 WHERE id=$1 AND NOT published AND (lease_until IS NULL OR lease_until<=now())`, e.ID, lease)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			if direct {
				continue
			}
			break
		}
		// No database connection is held during either network call.
		if direct {
			err = s.mail(ctx, e)
		} else {
			err = s.publish(ctx, e)
		}
		if errors.Is(err, context.DeadlineExceeded) || ctx.Err() != nil {
			return err
		}
		if err != nil {
			detail := fmt.Sprintf("Kafka delivery failed (%T)", err)
			if direct {
				detail = "Email delivery failed"
				var rejected providerError
				if errors.As(err, &rejected) {
					detail = rejected.Error()
				}
			}
			_, releaseErr := s.pool.Exec(ctx, `UPDATE outbox_events SET error_count=coalesce(error_count,0)+1,last_error=$3,
 lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2`, e.ID, lease, detail)
			if releaseErr != nil {
				return releaseErr
			}
			if direct {
				continue
			}
			break
		}
		tag, err = s.pool.Exec(ctx, "UPDATE outbox_events SET published=true,lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2", e.ID, lease)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			break
		}
	}
	return nil
}

func (s *service) publish(ctx context.Context, e event) error {
	timeout, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	msg := e.message()
	for delay := 100 * time.Millisecond; ; delay *= 2 {
		err := s.kafka.WriteMessages(timeout, msg)
		// A freshly created topic can still be electing its leader. Retry only
		// direct metadata errors, before the writer has enqueued any message.
		if delay > time.Second || (err != kafka.UnknownTopicOrPartition && err != kafka.LeaderNotAvailable) {
			return err
		}
		select {
		case <-timeout.Done():
			return timeout.Err()
		case <-time.After(delay):
		}
	}
}

func (e event) message() kafka.Message {
	return kafka.Message{Topic: e.Topic, Key: []byte(e.ID), Value: []byte(e.Payload),
		Headers: []kafka.Header{{Key: "SchemaVersion", Value: []byte("1")}, {Key: "EventID", Value: []byte(e.ID)}}}
}

type providerError struct {
	status int
	hint   string
}

func (e providerError) Error() string {
	return fmt.Sprintf("Email provider rejected delivery (HTTP %d): %s", e.status, e.hint)
}

var mailClient = &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (s *service) mail(ctx context.Context, e event) error {
	var data struct {
		Email, OTP, ResetToken, Time, Device string
		ExpiresAt                            time.Time
	}
	if err := json.Unmarshal([]byte(e.Payload), &data); err != nil {
		return err
	}
	if !data.ExpiresAt.IsZero() && !data.ExpiresAt.After(time.Now()) {
		return nil
	}
	if data.Email == "" {
		return errors.New("missing recipient")
	}
	var subject, body string
	switch e.Topic {
	case "otp.requested":
		if data.OTP == "" {
			return errors.New("missing OTP")
		}
		var hash string
		err := s.pool.QueryRow(ctx, `SELECT hashed_otp FROM otp_tokens WHERE email=$1 AND expires_at>now() AND failed_attempts<5`, data.Email).Scan(&hash)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if !matches(hash, data.OTP) {
			return nil
		}
		subject = "Your RiderSync verification code"
		body = "Your verification code is: " + data.OTP + "\nIt expires in 10 minutes."
	case "password.reset.requested":
		if data.ResetToken == "" {
			return errors.New("missing reset token")
		}
		subject = "RiderSync password reset"
		body = "Your password reset token is: " + data.ResetToken + "\nIt expires in one hour."
	case "security.login":
		subject = "New sign-in to RiderSync"
		body = "Your account was signed in at " + data.Time + " from " + data.Device + ". If this was not you, open RiderSync, change your password and review your active sessions."
	case "account.deleted":
		subject = "Your RiderSync account was deleted by an administrator"
		body = "A RiderSync administrator has deleted your account. You can no longer sign in or participate in rides using this account. If you believe this was a mistake, contact RiderSync support."
	default:
		return errors.New("unsupported email topic")
	}
	payload, err := json.Marshal(object{"sender": object{"email": os.Getenv("EMAIL_FROM"), "name": "RiderSync"}, "to": []object{{"email": data.Email}},
		"subject": subject, "textContent": body, "headers": object{"idempotencyKey": e.ID}})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, env("EMAIL_API_URL", "https://api.brevo.com/v3/smtp/email"), bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("api-key", os.Getenv("BREVO_API_KEY"))
	resp, err := mailClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	limited := io.LimitReader(resp.Body, 16384)
	if resp.StatusCode/100 != 2 {
		var rejection struct{ Code, Message string }
		_ = json.NewDecoder(limited).Decode(&rejection)
		if resp.StatusCode == 400 && rejection.Code == "duplicate_parameter" && strings.Contains(strings.ToLower(rejection.Message), "idempotency") {
			return nil
		}
		return providerError{resp.StatusCode, providerHint(resp.StatusCode, rejection.Code, rejection.Message)}
	}
	_, _ = io.Copy(io.Discard, limited)
	return nil
}

// Only fixed diagnostics may reach the DB. Provider response bodies can
// contain addresses, sensitive IPs or even fragments of credentials.
func providerHint(status int, code, message string) string {
	message = strings.ToLower(message)
	if strings.Contains(message, "ip address") && (strings.Contains(message, "unrecogn") || strings.Contains(message, "unauthor")) {
		return "Brevo blocked the sending IP. Review Authorized IPs for the Render auth service"
	}
	if code == "permission_denied" {
		return "Brevo API key lacks permission. Check transactional email sending access"
	}
	switch status {
	case 400:
		return "Brevo rejected email configuration. Verify EMAIL_FROM and review transactional logs"
	case 401:
		return "Brevo authentication rejected. Check BREVO_API_KEY and Authorized IPs"
	case 402:
		return "Brevo email credits unavailable. Review account quota"
	case 403:
		return "Brevo access denied. Check API key permissions, transactional account activation and Authorized IPs"
	case 429:
		return "Brevo rate limit reached. Delivery will be retried"
	default:
		return "Check Brevo transactional logs and service availability"
	}
}
