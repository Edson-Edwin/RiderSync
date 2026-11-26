package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/ridersync/platform"
	"log"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/segmentio/kafka-go"
)

var sendMail = deliverSMTP

type MessageReader interface {
	FetchMessage(ctx context.Context) (kafka.Message, error)
	CommitMessages(ctx context.Context, msgs ...kafka.Message) error
}

type MessageWriter interface {
	WriteMessages(ctx context.Context, msgs ...kafka.Message) error
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if platform.Hosted() {
		if err := validateEmailConfig(); err != nil {
			log.Fatal(err)
		}
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8089"
	}

	dialer, err := platform.Dialer()
	if err != nil {
		log.Fatal(err)
	}
	transport, err := platform.Transport()
	if err != nil {
		log.Fatal(err)
	}
	defer transport.CloseIdleConnections()

	srv := startHTTPServer(port)
	defer srv.Close()

	topics := []string{"otp.requested", "password.reset.requested", "security.login", "account.deleted"}
	reader := kafka.NewReader(kafka.ReaderConfig{
		Brokers:        platform.Brokers(),
		Dialer:         dialer,
		CommitInterval: 0,
		GroupID:        "notification-service-group",
		GroupTopics:    topics,
		MinBytes:       1,
		MaxBytes:       64 << 10,
	})

	dlqWriter := &kafka.Writer{
		Addr:         kafka.TCP(platform.Brokers()...),
		Transport:    transport,
		RequiredAcks: kafka.RequireAll,
		WriteTimeout: 10 * time.Second,
		ReadTimeout:  10 * time.Second,
		MaxAttempts:  3,
		Topic:        "notification.dlq",
		Balancer:     &kafka.LeastBytes{},
	}

	log.Printf("Starting Kafka Consumer for topics: %v", topics)
	defer reader.Close()
	defer dlqWriter.Close()
	processMessages(ctx, reader, dlqWriter)
}

func startHTTPServer(port string) *http.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "notification-service"})
	})
	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      mux,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	listener, err := net.Listen("tcp", ":"+port)
	if err != nil {
		log.Fatalf("HTTP listener failed: %v", err)
	}
	srv.Addr = listener.Addr().String()
	go func() {
		log.Printf("Starting notification-service HTTP server on port %s...", port)
		if err := srv.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Server failed to start: %v", err)
		}
	}()
	return srv
}

func processMessages(ctx context.Context, reader MessageReader, dlqWriter MessageWriter) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		m, err := reader.FetchMessage(ctx)
		if err != nil {
			log.Printf("Error fetching message: %v", err)
			if !platform.Sleep(ctx, time.Second) {
				return
			}
			continue
		}

		log.Printf("Received message on topic %s", m.Topic)

		err = processWithRetries(ctx, m)
		if err != nil {
			log.Printf("Message failed after retries. Publishing to DLQ...")
			dlqPayload := map[string]interface{}{
				"original_topic": m.Topic,
				"partition":      m.Partition,
				"offset":         m.Offset,
				"reason":         "delivery_failed",
				"timestamp":      time.Now().Format(time.RFC3339),
			}
			dlqBytes, _ := json.Marshal(dlqPayload)

			for {
				errDlq := dlqWriter.WriteMessages(ctx, kafka.Message{Value: dlqBytes})
				if errDlq == nil {
					break
				}
				log.Printf("DLQ delivery failed; original message remains uncommitted: %v", errDlq)
				select {
				case <-ctx.Done():
					return
				case <-time.After(250 * time.Millisecond):
				}
			}

		}

		if !platform.Commit(ctx, reader, m) {
			return
		}
	}
}

func processWithRetries(ctx context.Context, m kafka.Message) error {
	maxRetries := 3
	var err error

	for i := 0; i < maxRetries; i++ {
		err = handleMessageContext(ctx, m)
		if err == nil {
			return nil
		}

		log.Printf("Delivery attempt %d failed", i+1)

		if i < maxRetries-1 {
			backoff := time.Duration(1<<i) * time.Second
			log.Printf("Retrying in %v...", backoff)
			if !platform.Sleep(ctx, backoff) {
				return ctx.Err()
			}
		}
	}

	return fmt.Errorf("exhausted all retries. last error: %v", err)
}

func handleMessage(m kafka.Message) error { return handleMessageContext(context.Background(), m) }
func handleMessageContext(ctx context.Context, m kafka.Message) error {
	var payload map[string]interface{}
	if err := json.Unmarshal(m.Value, &payload); err != nil {
		return fmt.Errorf("invalid json payload: %v", err)
	}

	if expiry, ok := payload["expiresAt"].(string); ok {
		expires, err := time.Parse(time.RFC3339Nano, expiry)
		if err != nil {
			return fmt.Errorf("invalid notification expiration")
		}
		if !time.Now().Before(expires) {
			return nil
		} // Ack expired credentials without emailing them.
	}
	email, ok := payload["email"].(string)
	if !ok || email == "" {
		return fmt.Errorf("missing or invalid email field")
	}

	if os.Getenv("BREVO_API_KEY") != "" {
		return sendHTTPS(ctx, m, payload)
	}
	if platform.Hosted() {
		return fmt.Errorf("HTTPS email provider not configured")
	}
	smtpHost := os.Getenv("SMTP_HOST")
	if smtpHost == "" {
		if os.Getenv("EMAIL_MOCK") != "true" {
			return fmt.Errorf("email delivery not configured")
		}
		log.Printf("========== EMAIL DISPATCH MOCK ==========")
		log.Print("Explicit development mock delivery")
		if strings.Contains(email, "fail") {
			return fmt.Errorf("simulated network error for testing DLQ")
		}
		return nil
	}

	log.Print("Attempting SMTP dispatch")

	smtpPort := os.Getenv("SMTP_PORT")
	if smtpPort == "" {
		smtpPort = "587"
	}
	smtpUser := os.Getenv("SMTP_USER")
	smtpPass := os.Getenv("SMTP_PASS")
	fromEmail := os.Getenv("FROM_EMAIL")
	if fromEmail == "" {
		fromEmail = smtpUser
	}

	auth := smtp.PlainAuth("", smtpUser, smtpPass, smtpHost)

	var subject, body string
	if otp, ok := payload["otp"].(string); ok {
		subject = "Your RiderSync Verification Code"
		body = fmt.Sprintf("Welcome to RiderSync!\n\nYour OTP is: %s\n\nThis code will expire in 10 minutes.", otp)
	} else if device, ok := payload["device"].(string); ok && m.Topic == "security.login" {
		subject = "New sign-in to RiderSync"
		body = fmt.Sprintf("Your account was signed in at %v from %s. If this was not you, change your password and review active sessions in RiderSync.", payload["time"], device)
	} else if m.Topic == "account.deleted" {
		subject = "Your RiderSync account was deleted by an administrator"
		body = "A RiderSync administrator has deleted your account. You can no longer sign in or participate in rides using this account. If you believe this was a mistake, contact RiderSync support."
	} else if token, ok := payload["resetToken"].(string); ok {
		subject = "RiderSync Password Reset"
		body = fmt.Sprintf("You requested a password reset.\n\nYour reset token is: %s\n\nThis token will expire in 1 hour.", token)
	} else {
		subject = "RiderSync Notification"
		body = string(m.Value)
	}

	msg := []byte(fmt.Sprintf("To: %s\r\nFrom: %s\r\nSubject: %s\r\n\r\n%s\r\n", email, fromEmail, subject, body))

	err := sendMail(ctx, net.JoinHostPort(smtpHost, smtpPort), auth, fromEmail, []string{email}, msg)
	if err != nil {
		return fmt.Errorf("smtp dispatch failed")
	}

	return nil
}
