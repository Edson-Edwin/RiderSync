package main

import (
	"context"
	"encoding/json"
	"github.com/segmentio/kafka-go"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAccountDeletionNotificationExplainsAdminRemoval(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "fixture-secret")
	t.Setenv("EMAIL_FROM", "sender@example.com")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		if body["subject"] != "Your RiderSync account was deleted by an administrator" {
			t.Error("missing deletion subject")
		}
		if !strings.Contains(body["textContent"].(string), "A RiderSync administrator has deleted your account.") {
			t.Error("missing admin deletion explanation")
		}
		if body["to"].([]interface{})[0].(map[string]interface{})["email"] != "deleted@example.com" {
			t.Error("wrong recipient")
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer server.Close()
	t.Setenv("EMAIL_API_URL", server.URL)
	if err := handleMessage(kafka.Message{Topic: "account.deleted", Key: []byte("deletion-event"), Value: []byte(`{"email":"deleted@example.com","deletedBy":"ADMIN"}`)}); err != nil {
		t.Fatal(err)
	}
}

func TestHTTPSDeliveryAndReplayKey(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "fixture-secret")
	t.Setenv("EMAIL_FROM", "sender@example.com")
	var keys []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("api-key") != "fixture-secret" {
			t.Error("missing provider authentication")
		}
		var body map[string]interface{}
		json.NewDecoder(r.Body).Decode(&body)
		keys = append(keys, body["headers"].(map[string]interface{})["idempotencyKey"].(string))
		if body["textContent"] != "Your verification code is: 123456" {
			t.Error("missing OTP")
		}
		w.WriteHeader(201)
	}))
	defer server.Close()
	t.Setenv("EMAIL_API_URL", server.URL)
	message := kafka.Message{Topic: "otp.requested", Partition: 1, Offset: 42, Key: []byte("outbox-event-id"), Value: []byte(`{"email":"rider@example.com","otp":"123456"}`)}
	for i := 0; i < 2; i++ {
		message.Offset++ // Same outbox event may be republished at another offset.
		if err := handleMessageContext(context.Background(), message); err != nil {
			t.Fatal(err)
		}
	}
	if len(keys) != 2 || keys[0] != keys[1] || len(keys[0]) != 36 {
		t.Fatal("replay changed idempotency key")
	}
}
func TestEmailFailureNotAcknowledgedOrLeaked(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "fixture-secret")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(429)
		w.Write([]byte("secret token and customer email"))
	}))
	defer server.Close()
	t.Setenv("EMAIL_API_URL", server.URL)
	err := handleMessage(kafka.Message{Value: []byte(`{"email":"rider@example.com","otp":"123456"}`)})
	if err == nil || !strings.Contains(err.Error(), "429") || strings.Contains(err.Error(), "secret") {
		t.Fatalf("unexpected error %v", err)
	}
}
func TestMissingProviderFails(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "")
	t.Setenv("SMTP_HOST", "")
	t.Setenv("EMAIL_MOCK", "")
	if handleMessage(kafka.Message{Value: []byte(`{"email":"rider@example.com","otp":"123456"}`)}) == nil {
		t.Fatal("missing provider reported success")
	}
}

func TestProviderDuplicateIsAlreadyDelivered(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "fixture")
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		w.Write([]byte(`{"code":"duplicate_parameter","message":"Email for the idempotency key has already been processed"}`))
	}))
	defer server.Close()
	previous := emailClient
	emailClient = server.Client()
	defer func() { emailClient = previous }()
	t.Setenv("EMAIL_API_URL", server.URL)
	if err := handleMessage(kafka.Message{Value: []byte(`{"email":"rider@example.com","otp":"123456"}`)}); err != nil {
		t.Fatal(err)
	}
}

func TestExpiredCredentialIsNotSent(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "")
	t.Setenv("SMTP_HOST", "")
	t.Setenv("EMAIL_MOCK", "")
	if err := handleMessage(kafka.Message{Value: []byte(`{"email":"rider@example.com","otp":"123456","expiresAt":"2000-01-01T00:00:00Z"}`)}); err != nil {
		t.Fatalf("expired message must be acknowledged without a provider call: %v", err)
	}
}

func TestLoginAlertUsesConfiguredEmailDelivery(t *testing.T) {
	t.Setenv("BREVO_API_KEY", "fixture-secret")
	t.Setenv("EMAIL_FROM", "sender@example.com")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		json.NewDecoder(r.Body).Decode(&body)
		if body["subject"] != "New sign-in to RiderSync" || !strings.Contains(body["textContent"].(string), "Test phone") {
			t.Error("login alert missing device information")
		}
		if strings.Contains(body["textContent"].(string), "reset token") {
			t.Error("login alert used password reset template")
		}
		w.WriteHeader(201)
	}))
	defer server.Close()
	t.Setenv("EMAIL_API_URL", server.URL)
	if err := handleMessage(kafka.Message{Topic: "security.login", Value: []byte(`{"email":"rider@example.com","device":"Test phone","time":"2026-10-19T00:00:00Z"}`)}); err != nil {
		t.Fatal(err)
	}
}
