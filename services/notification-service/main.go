package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"strings"
	"time"

	"github.com/segmentio/kafka-go"
)

var sendMail = smtp.SendMail

type MessageReader interface {
	FetchMessage(ctx context.Context) (kafka.Message, error)
	CommitMessages(ctx context.Context, msgs ...kafka.Message) error
}

type MessageWriter interface {
	WriteMessages(ctx context.Context, msgs ...kafka.Message) error
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8089"
	}

	kafkaBroker := os.Getenv("KAFKA_BROKER")
	if kafkaBroker == "" {
		kafkaBroker = "kafka:29092"
	}

	srv := startHTTPServer(port)
	defer srv.Close()

	topics := []string{"otp.requested", "password.reset.requested"}
	reader := kafka.NewReader(kafka.ReaderConfig{
		Brokers:     []string{kafkaBroker},
		GroupID:     "notification-service-group",
		GroupTopics: topics,
		MinBytes:    1,
		MaxBytes:    64 << 10,
	})

	dlqWriter := &kafka.Writer{
		Addr:     kafka.TCP(kafkaBroker),
		Topic:    "notification.dlq",
		Balancer: &kafka.LeastBytes{},
	}

	log.Printf("Starting Kafka Consumer for topics: %v", topics)
	ctx := context.Background()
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
			time.Sleep(10 * time.Millisecond) // reduced for testing
			continue
		}

		log.Printf("Received message on topic %s", m.Topic)

		err = processWithRetries(ctx, m)
		if err != nil {
			log.Printf("Message failed after retries. Publishing to DLQ...")
			dlqPayload := map[string]interface{}{
				"original_topic": m.Topic,
				"error":          err.Error(),
				"payload":        string(m.Value),
				"timestamp":      time.Now().Format(time.RFC3339),
			}
			dlqBytes, _ := json.Marshal(dlqPayload)

			for {
				errDlq := dlqWriter.WriteMessages(ctx, kafka.Message{Key: m.Key, Value: dlqBytes})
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

		if err := reader.CommitMessages(ctx, m); err != nil {
			log.Printf("Failed to commit message: %v", err)
		}
	}
}

func processWithRetries(ctx context.Context, m kafka.Message) error {
	maxRetries := 3
	var err error

	for i := 0; i < maxRetries; i++ {
		err = handleMessage(m)
		if err == nil {
			return nil
		}

		log.Printf("Attempt %d failed: %v", i+1, err)

		if i < maxRetries-1 {
			backoff := time.Duration(1<<i) * 10 * time.Millisecond
			log.Printf("Retrying in %v...", backoff)
			time.Sleep(backoff)
		}
	}

	return fmt.Errorf("exhausted all retries. last error: %v", err)
}

func handleMessage(m kafka.Message) error {
	var payload map[string]interface{}
	if err := json.Unmarshal(m.Value, &payload); err != nil {
		return fmt.Errorf("invalid json payload: %v", err)
	}

	email, ok := payload["email"].(string)
	if !ok || email == "" {
		return fmt.Errorf("missing or invalid email field")
	}

	smtpHost := os.Getenv("SMTP_HOST")
	if smtpHost == "" {
		log.Printf("========== EMAIL DISPATCH MOCK ==========")
		log.Printf("TO: %s", email)
		if strings.Contains(email, "fail") {
			return fmt.Errorf("simulated network error for testing DLQ")
		}
		return nil
	}

	log.Printf("Attempting real SMTP dispatch to %s...", email)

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
	} else if token, ok := payload["resetToken"].(string); ok {
		subject = "RiderSync Password Reset"
		body = fmt.Sprintf("You requested a password reset.\n\nYour reset token is: %s\n\nThis token will expire in 1 hour.", token)
	} else {
		subject = "RiderSync Notification"
		body = string(m.Value)
	}

	msg := []byte(fmt.Sprintf("To: %s\r\nFrom: %s\r\nSubject: %s\r\n\r\n%s\r\n", email, fromEmail, subject, body))

	err := sendMail(smtpHost+":"+smtpPort, auth, fromEmail, []string{email}, msg)
	if err != nil {
		return fmt.Errorf("smtp dispatch failed: %v", err)
	}

	return nil
}
