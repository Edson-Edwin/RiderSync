package kafka

import (
	"context"
	"errors"
	broker "github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"os"
	"testing"
	"time"
)

type fakeProducer struct {
	result  error
	queued  chan struct{}
	release chan struct{}
}

func (p *fakeProducer) Produce(msg *broker.Message, delivery chan broker.Event) error {
	close(p.queued)
	go func() { <-p.release; msg.TopicPartition.Error = p.result; delivery <- msg }()
	return nil
}
func (*fakeProducer) Events() chan broker.Event { return nil }
func (*fakeProducer) Close()                    {}

func TestOutboxWaitsForAcknowledgementAndRetainsFailedRows(t *testing.T) {
	pool, cleanup := setupTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	_, err := pool.Exec(ctx, `CREATE TABLE event_outbox(id uuid PRIMARY KEY, aggregate_id uuid, event_type text,payload jsonb,created_at timestamptz DEFAULT NOW(),published_at timestamptz)`)
	if err != nil {
		t.Fatal(err)
	}
	for _, failed := range []bool{true, false} {
		_, err = pool.Exec(ctx, `TRUNCATE event_outbox; INSERT INTO event_outbox(id,aggregate_id,event_type,payload) VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','CREATED','{}')`)
		if err != nil {
			t.Fatal(err)
		}
		upgrade, err := os.ReadFile("../../../migrations/052_outbox_delivery_leases.up.sql")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pool.Exec(ctx, string(upgrade)); err != nil {
			t.Fatal(err)
		}
		producer := &fakeProducer{queued: make(chan struct{}), release: make(chan struct{})}
		if failed {
			producer.result = errors.New("broker rejected delivery")
		}
		publisher := &OutboxPublisher{db: pool, producer: producer, topic: "test"}
		done := make(chan struct{})
		go func() { publisher.publishBatch(ctx); close(done) }()
		select {
		case <-producer.queued:
		case <-time.After(3 * time.Second):
			t.Fatal("no publish")
		}
		var published bool
		if err = pool.QueryRow(ctx, `SELECT published_at IS NOT NULL FROM event_outbox`).Scan(&published); err != nil {
			t.Fatal(err)
		}
		if published {
			t.Fatal("row marked before broker ack")
		}
		// A second replica must skip the leased row while the first waits for Kafka.
		publisher.publishBatch(ctx)
		close(producer.release)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("publisher stuck")
		}
		if err = pool.QueryRow(ctx, `SELECT published_at IS NOT NULL FROM event_outbox`).Scan(&published); err != nil {
			t.Fatal(err)
		}
		var leaseReleased bool
		if err := pool.QueryRow(ctx, "SELECT lease_id IS NULL FROM event_outbox").Scan(&leaseReleased); err != nil || !leaseReleased {
			t.Fatalf("unexpected remaining lease after delivery result: %v", err)
		}
		if published == failed {
			t.Fatalf("published=%v after failed=%v delivery", published, failed)
		}
	}
}
