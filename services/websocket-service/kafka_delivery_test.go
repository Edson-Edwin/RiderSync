package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/segmentio/kafka-go"
)

// Opt in to a real local broker; create and remove only a unique fixture topic.
func TestKafkaAcknowledgedTelemetryDelivery(t *testing.T) {
	broker := os.Getenv("WS_KAFKA_TEST_BROKER")
	if broker == "" {
		t.Skip("set WS_KAFKA_TEST_BROKER for the real broker integration test")
	}
	t.Setenv("KAFKA_BROKER", broker)
	topic := fmt.Sprintf("ws-hardening-fixture-%d", time.Now().UnixNano())
	transport := &kafka.Transport{DialTimeout: time.Second}
	defer transport.CloseIdleConnections()
	client := &kafka.Client{Addr: kafka.TCP(broker), Transport: transport, Timeout: 5 * time.Second}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	created, err := client.CreateTopics(ctx, &kafka.CreateTopicsRequest{Topics: []kafka.TopicConfig{{Topic: topic, NumPartitions: 1, ReplicationFactor: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	for _, err := range created.Errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := client.DeleteTopics(cleanup, &kafka.DeleteTopicsRequest{Topics: []string{topic}}); err != nil {
			t.Errorf("fixture cleanup: %v", err)
		}
	}()
	writer := makeTelemetryWriter()
	writer.Topic = topic
	defer writer.Close()
	defer writer.Transport.(*kafka.Transport).CloseIdleConnections()
	publisher := newTelemetryPublisher(writer, 2)
	expected := testLocation("fixture-rider")
	expected.SpeedKmh = 27
	if err := publisher.Enqueue(expected); err != nil {
		t.Fatal(err)
	}
	for {
		if err = publisher.publishBatch(ctx); err == nil {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatalf("delivery never acknowledged: %v", err)
		case <-time.After(100 * time.Millisecond):
		}
	}
	if publisher.Status().Pending != 0 || publisher.Status().Delivered != 1 {
		t.Fatal("acknowledged delivery did not clear exactly one pending update")
	}
	reader := kafka.NewReader(kafka.ReaderConfig{Brokers: []string{broker}, Topic: topic, MinBytes: 1, MaxBytes: 4096, MaxWait: 100 * time.Millisecond, StartOffset: kafka.FirstOffset})
	defer reader.Close()
	message, err := reader.ReadMessage(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var actual LocationBroadcast
	if err = json.Unmarshal(message.Value, &actual); err != nil {
		t.Fatal(err)
	}
	if actual.UserID != expected.UserID || actual.SpeedKmh != 27 {
		t.Fatalf("unexpected broker record: %+v", actual)
	}
}
