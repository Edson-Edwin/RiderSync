package main

import (
	"testing"
	"github.com/segmentio/kafka-go"
)

func TestHandleMessage_ValidOTP(t *testing.T) {
	msg := kafka.Message{
		Topic: "otp.requested",
		Value: []byte(`{"email": "test@example.com", "otp": "123456"}`),
	}

	err := handleMessage(msg)
	if err != nil {
		t.Errorf("handleMessage failed: %v", err)
	}
}

func TestHandleMessage_MissingEmail(t *testing.T) {
	msg := kafka.Message{
		Topic: "otp.requested",
		Value: []byte(`{"otp": "123456"}`),
	}

	err := handleMessage(msg)
	if err == nil {
		t.Errorf("Expected handleMessage to fail without email")
	}
}

func TestHandleMessage_SimulatedFailure(t *testing.T) {
	msg := kafka.Message{
		Topic: "otp.requested",
		Value: []byte(`{"email": "fail@example.com", "otp": "123456"}`),
	}

	err := handleMessage(msg)
	if err == nil {
		t.Errorf("Expected handleMessage to fail with simulated fail email")
	}
}
