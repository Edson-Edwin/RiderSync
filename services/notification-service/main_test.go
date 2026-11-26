package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/smtp"
	"os"
	"testing"
	"time"

	"github.com/segmentio/kafka-go"
)

// Mocks

type MockReader struct {
	FetchMessageFunc   func(ctx context.Context) (kafka.Message, error)
	CommitMessagesFunc func(ctx context.Context, msgs ...kafka.Message) error
}

func (m *MockReader) FetchMessage(ctx context.Context) (kafka.Message, error) {
	return m.FetchMessageFunc(ctx)
}

func (m *MockReader) CommitMessages(ctx context.Context, msgs ...kafka.Message) error {
	return m.CommitMessagesFunc(ctx, msgs...)
}

type MockWriter struct {
	WriteMessagesFunc func(ctx context.Context, msgs ...kafka.Message) error
}

func (m *MockWriter) WriteMessages(ctx context.Context, msgs ...kafka.Message) error {
	return m.WriteMessagesFunc(ctx, msgs...)
}

// Tests

func TestStartHTTPServer(t *testing.T) {
	srv := startHTTPServer("0")
	defer srv.Close()

	time.Sleep(100 * time.Millisecond) // let server start

	_, port, _ := net.SplitHostPort(srv.Addr)
	resp, err := http.Get("http://127.0.0.1:" + port + "/health")
	if err != nil {
		t.Fatalf("Failed to GET /health: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Errorf("Expected status 200, got %d", resp.StatusCode)
	}

	var body map[string]string
	json.NewDecoder(resp.Body).Decode(&body)
	if body["status"] != "UP" {
		t.Errorf("Expected status UP, got %v", body["status"])
	}
}

func TestProcessMessages(t *testing.T) {
	t.Setenv("EMAIL_MOCK", "true")
	commitFailed := false
	ctx, cancel := context.WithCancel(context.Background())

	msgCount := 0
	mockReader := &MockReader{
		FetchMessageFunc: func(ctx context.Context) (kafka.Message, error) {
			if msgCount == 0 {
				msgCount++
				return kafka.Message{
					Topic: "test.topic",
					Value: []byte(`{"email":"test@example.com","otp":"123"}`),
				}, nil
			}
			if msgCount == 1 {
				msgCount++
				return kafka.Message{
					Topic: "test.topic",
					Value: []byte(`{"email":"fail@example.com","otp":"123"}`), // this will fail and go to DLQ
				}, nil
			}
			if msgCount == 2 {
				msgCount++
				return kafka.Message{}, errors.New("fetch error")
			}
			cancel() // cancel context to stop loop
			return kafka.Message{}, errors.New("stop")
		},
		CommitMessagesFunc: func(ctx context.Context, msgs ...kafka.Message) error {
			if !commitFailed && string(msgs[0].Value) == `{"email":"test@example.com","otp":"123"}` {
				commitFailed = true
				return errors.New("commit error")
			}
			return nil
		},
	}

	dlqCount := 0
	mockWriter := &MockWriter{
		WriteMessagesFunc: func(ctx context.Context, msgs ...kafka.Message) error {
			dlqCount++
			var ref map[string]any
			if err := json.Unmarshal(msgs[0].Value, &ref); err != nil || len(ref) != 5 || ref["reason"] != "delivery_failed" || ref["offset"] == nil || ref["partition"] == nil || len(msgs[0].Key) != 0 {
				t.Fatalf("dead letter must contain only an event reference and diagnostic")
			}
			if dlqCount == 2 {
				return errors.New("dlq write error")
			}
			return nil
		},
	}

	processMessages(ctx, mockReader, mockWriter)
}

func TestHandleMessage(t *testing.T) {
	t.Setenv("EMAIL_MOCK", "true")
	os.Setenv("SMTP_HOST", "") // ensure mock mode initially

	tests := []struct {
		name    string
		msg     kafka.Message
		wantErr bool
	}{
		{"invalid json", kafka.Message{Value: []byte(`{`)}, true},
		{"missing email", kafka.Message{Value: []byte(`{"otp":"123"}`)}, true},
		{"mock success otp", kafka.Message{Value: []byte(`{"email":"test@example.com","otp":"123"}`)}, false},
		{"mock success reset", kafka.Message{Value: []byte(`{"email":"test@example.com","resetToken":"123"}`)}, false},
		{"mock success unknown", kafka.Message{Value: []byte(`{"email":"test@example.com","foo":"bar"}`)}, false},
		{"mock failure", kafka.Message{Value: []byte(`{"email":"fail@example.com","otp":"123"}`)}, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := handleMessage(tt.msg)
			if (err != nil) != tt.wantErr {
				t.Errorf("handleMessage() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestHandleMessageRealSMTP(t *testing.T) {
	os.Setenv("SMTP_HOST", "smtp.example.com")
	defer os.Unsetenv("SMTP_HOST")

	// override sendMail
	originalSendMail := sendMail
	defer func() { sendMail = originalSendMail }()

	sendMail = func(ctx context.Context, addr string, a smtp.Auth, from string, to []string, msg []byte) error {
		return nil
	}

	msg := kafka.Message{Value: []byte(`{"email":"test@example.com","otp":"123"}`)}
	err := handleMessage(msg)
	if err != nil {
		t.Errorf("Expected success, got %v", err)
	}

	// test SMTP failure
	sendMail = func(ctx context.Context, addr string, a smtp.Auth, from string, to []string, msg []byte) error {
		return errors.New("smtp error")
	}
	err = handleMessage(msg)
	if err == nil {
		t.Errorf("Expected error, got nil")
	}
}

func TestProcessWithRetries(t *testing.T) {
	t.Setenv("EMAIL_MOCK", "true")
	os.Setenv("SMTP_HOST", "")
	ctx := context.Background()

	// success first try
	msg := kafka.Message{Value: []byte(`{"email":"test@example.com","otp":"123"}`)}
	if err := processWithRetries(ctx, msg); err != nil {
		t.Errorf("Expected success, got %v", err)
	}

	// failure
	msgFail := kafka.Message{Value: []byte(`{"email":"fail@example.com","otp":"123"}`)}
	if err := processWithRetries(ctx, msgFail); err == nil {
		t.Errorf("Expected failure, got nil")
	}
}

func TestSMTPStalledGreetingHonorsContext(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() { result <- deliverSMTP(ctx, listener.Addr().String(), nil, "sender@example.invalid", nil, nil) }()
	conn, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	cancel()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("expected cancellation")
		}
	case <-time.After(time.Second):
		t.Fatal("SMTP greeting held consumer after cancel")
	}
}
