package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/smtp"
	"os"
	"strings"
	"time"

	"github.com/segmentio/kafka-go"
)

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8089"
	}

	kafkaBroker := os.Getenv("KAFKA_BROKER")
	if kafkaBroker == "" {
		kafkaBroker = "kafka:29092"
	}

	// Start healthcheck server in background
	go func() {
		http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "notification-service"})
		})
		log.Printf("Starting notification-service HTTP server on port %s...", port)
		srv := &http.Server{
		Addr:         ":" + port,
		Handler:      nil,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	if err := srv.ListenAndServe(); err != nil {
			log.Fatalf("Server failed to start: %v", err)
		}
	}()

	// Setup Kafka Reader (Consumer)
	groupID := "notification-service-group"
	topics := []string{"otp.requested", "password.reset.requested"}
	
	reader := kafka.NewReader(kafka.ReaderConfig{
		Brokers:  []string{kafkaBroker},
		GroupID:  groupID,
		GroupTopics: topics,
		MinBytes: 10e3, // 10KB
		MaxBytes: 10e6, // 10MB
	})

	// Setup Kafka Writer (Producer) for DLQ
	dlqWriter := &kafka.Writer{
		Addr:     kafka.TCP(kafkaBroker),
		Topic:    "notification.dlq",
		Balancer: &kafka.LeastBytes{},
	}

	log.Printf("Starting Kafka Consumer for topics: %v", topics)

	ctx := context.Background()

	for {
		m, err := reader.FetchMessage(ctx)
		if err != nil {
			log.Printf("Error fetching message: %v", err)
			time.Sleep(1 * time.Second)
			continue
		}

		log.Printf("Received message on topic %s: %s", m.Topic, string(m.Value))

		// Process the message with retries
		err = processWithRetries(ctx, m)

		if err != nil {
			log.Printf("Message failed after 3 retries. Publishing to DLQ...")
			dlqPayload := map[string]interface{}{
				"original_topic": m.Topic,
				"error":          err.Error(),
				"payload":        string(m.Value),
				"timestamp":      time.Now().Format(time.RFC3339),
			}
			dlqBytes, _ := json.Marshal(dlqPayload)

			errDlq := dlqWriter.WriteMessages(ctx, kafka.Message{
				Key:   m.Key,
				Value: dlqBytes,
			})

			if errDlq != nil {
				log.Printf("CRITICAL: Failed to write to DLQ: %v", errDlq)
			} else {
				log.Printf("Successfully published message to DLQ.")
			}
		}

		// Commit the message (Acknowledge)
		if err := reader.CommitMessages(ctx, m); err != nil {
			log.Printf("Failed to commit message: %v", err)
		}
	}
}

func processWithRetries(ctx context.Context, m kafka.Message) error {
	// ctx is unused right now, but kept for future SMTP timeout propagation
	_ = ctx
	maxRetries := 3
	var err error

	for i := 0; i < maxRetries; i++ {
		err = handleMessage(m)
		if err == nil {
			return nil // Success
		}
		
		log.Printf("Attempt %d failed: %v", i+1, err)
		
		if i < maxRetries-1 {
			backoff := time.Duration(1<<i) * time.Second // 1s, 2s
			log.Printf("Retrying in %v...", backoff)
			time.Sleep(backoff)
		}
	}
	
	return fmt.Errorf("exhausted all retries. last error: %v", err)
}

func handleMessage(m kafka.Message) error {
	// Parse JSON payload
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
		// Mock Mode
		log.Printf("========== EMAIL DISPATCH MOCK ==========")
		log.Printf("TO: %s", email)
		log.Printf("TOPIC: %s", m.Topic)
		if otp, ok := payload["otp"].(string); ok {
			log.Printf("BODY: Your OTP is %s", otp)
		} else if token, ok := payload["resetToken"].(string); ok {
			log.Printf("BODY: Your Password Reset Token is %s", token)
		} else {
			log.Printf("BODY: %s", string(m.Value))
		}
		log.Printf("=========================================")

		// Simulate random failure for DLQ testing if email contains "fail"
		if strings.Contains(email, "fail") {
			return fmt.Errorf("simulated network error for testing DLQ")
		}

		return nil
	}

	// Real SMTP logic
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

	msg := fmt.Appendf(nil, "To: %s\r\n"+
		"From: %s\r\n"+
		"Subject: %s\r\n"+
		"\r\n"+
		"%s\r\n", email, fromEmail, subject, body)

	err := smtp.SendMail(smtpHost+":"+smtpPort, auth, fromEmail, []string{email}, msg)
	if err != nil {
		return fmt.Errorf("smtp dispatch failed: %v", err)
	}

	log.Printf("Successfully sent email to %s", email)
	return nil
}
