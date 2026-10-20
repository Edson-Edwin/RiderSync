package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/segmentio/kafka-go"
)

var emailClient = &http.Client{Timeout: 15 * time.Second}

func sendHTTPS(ctx context.Context, m kafka.Message, payload map[string]interface{}) error {
	email, _ := payload["email"].(string)
	var subject, body string
	if otp, ok := payload["otp"].(string); ok && otp != "" {
		subject = "Your RiderSync verification code"
		body = "Your verification code is: " + otp
	} else if device, ok := payload["device"].(string); ok && m.Topic == "security.login" {
		subject = "New sign-in to RiderSync"
		body = fmt.Sprintf("Your account was signed in at %v from %s. If this was not you, change your password and review active sessions in RiderSync.", payload["time"], device)
	} else if m.Topic == "account.deleted" {
		subject = "Your RiderSync account was deleted by an administrator"
		body = "A RiderSync administrator has deleted your account. You can no longer sign in or participate in rides using this account. If you believe this was a mistake, contact RiderSync support."
	} else if token, ok := payload["resetToken"].(string); ok && token != "" {
		subject = "RiderSync password reset"
		body = "Your password reset token is: " + token
	} else {
		return fmt.Errorf("unsupported notification payload")
	}
	// Same delivery key on broker replay, independent of consumer restarts.
	identity := fmt.Sprintf("%s:%d:%d", m.Topic, m.Partition, m.Offset)
	if len(m.Key) > 0 {
		identity = m.Topic + ":" + string(m.Key)
	}
	digest := sha256.Sum256([]byte(identity))
	digest[6] = (digest[6] & 0x0f) | 0x40
	digest[8] = (digest[8] & 0x3f) | 0x80
	key := fmt.Sprintf("%x-%x-%x-%x-%x", digest[:4], digest[4:6], digest[6:8], digest[8:10], digest[10:16])
	data, _ := json.Marshal(map[string]interface{}{"sender": map[string]string{"email": os.Getenv("EMAIL_FROM")}, "to": []map[string]string{{"email": email}}, "subject": subject, "textContent": body, "headers": map[string]string{"idempotencyKey": key}})
	endpoint := os.Getenv("EMAIL_API_URL")
	if endpoint == "" {
		endpoint = "https://api.brevo.com/v3/smtp/email"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(data))
	if err != nil {
		return fmt.Errorf("invalid email endpoint")
	}
	req.Header.Set("api-key", os.Getenv("BREVO_API_KEY"))
	req.Header.Set("Content-Type", "application/json")
	resp, err := emailClient.Do(req)
	if err != nil {
		return fmt.Errorf("email provider unavailable")
	}
	defer resp.Body.Close()
	responseBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode == 400 {
		var failure struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		}
		if json.Unmarshal(responseBody, &failure) == nil && failure.Code == "duplicate_parameter" && strings.Contains(strings.ToLower(failure.Message), "idempotency") {
			return nil
		}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("email provider returned HTTP %d", resp.StatusCode)
	}
	return nil
}
func validateEmailConfig() error {
	if strings.TrimSpace(os.Getenv("BREVO_API_KEY")) == "" || strings.TrimSpace(os.Getenv("EMAIL_FROM")) == "" {
		return fmt.Errorf("BREVO_API_KEY and EMAIL_FROM required for HTTPS email")
	}
	if endpoint := os.Getenv("EMAIL_API_URL"); endpoint != "" && !strings.HasPrefix(endpoint, "https://") {
		return fmt.Errorf("email endpoint must use HTTPS")
	}
	return nil
}
