package kafka

import (
	"context"
	"errors"
	broker "github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/stretchr/testify/require"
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
	_, err := pool.Exec(ctx, `CREATE TABLE event_outbox(id uuid PRIMARY KEY, aggregate_id uuid, event_type text,payload jsonb,created_at timestamptz DEFAULT NOW(),published_at timestamptz,claim_id uuid,failed_at timestamptz,retry_count integer default 0,next_attempt_at timestamptz default '-infinity')`)
	if err != nil {
		t.Fatal(err)
	}
	for _, failed := range []bool{true, false} {
		_, err = pool.Exec(ctx, `TRUNCATE event_outbox; INSERT INTO event_outbox(id,aggregate_id,event_type,payload) VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','CREATED','{}')`)
		if err != nil {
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
		close(producer.release)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("publisher stuck")
		}
		if err = pool.QueryRow(ctx, `SELECT published_at IS NOT NULL FROM event_outbox`).Scan(&published); err != nil {
			t.Fatal(err)
		}
		if published == failed {
			t.Fatalf("published=%v after failed=%v delivery", published, failed)
		}
	}
}

func TestOutboxClaimsDoNotBlockIndependentAggregates(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()
	ctx := context.Background()
	_, err := db.Exec(ctx, `CREATE TABLE event_outbox(id uuid PRIMARY KEY,aggregate_id uuid NOT NULL,event_type text,payload jsonb,created_at timestamptz,published_at timestamptz,retry_count int default 0);
 CREATE TABLE operational_outbox(id uuid PRIMARY KEY,recipient_id uuid NOT NULL,created_at timestamptz);`)
	require.NoError(t, err)
	migration, err := os.ReadFile("../../../migrations/015_outbox_delivery_claims.up.sql")
	require.NoError(t, err)
	_, err = db.Exec(ctx, string(migration))
	require.NoError(t, err)
	_, err = db.Exec(ctx, `INSERT INTO event_outbox(id,aggregate_id,event_type,payload,created_at)
 VALUES('00000000-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','1','{}','2020-01-01'),
 ('00000000-0000-0000-0000-000000000002','aaaaaaaa-0000-0000-0000-000000000001','2','{}','2020-01-02'),
 ('00000000-0000-0000-0000-000000000003','bbbbbbbb-0000-0000-0000-000000000001','3','{}','2020-01-03')`)
	require.NoError(t, err)
	stalled := &fakeProducer{result: errors.New("synthetic broker failure"), queued: make(chan struct{}), release: make(chan struct{})}
	first := &OutboxPublisher{db: db, producer: stalled, topic: "fixture"}
	done := make(chan struct{})
	go func() { defer close(done); first.publishBatch(ctx) }()
	select {
	case <-stalled.queued:
	case <-time.After(time.Second):
		t.Fatal("first worker did not claim")
	}
	other := &noticeRecorder{}
	second := &OutboxPublisher{db: db, producer: other, topic: "fixture"}
	second.publishBatch(ctx)
	close(stalled.release)
	<-done
	require.Len(t, other.messages, 1)
	require.Equal(t, "3", string(other.messages[0].Headers[0].Value))
	var scheduled bool
	require.NoError(t, db.QueryRow(ctx, `SELECT retry_count=1 AND next_attempt_at>now() FROM event_outbox WHERE event_type='1'`).Scan(&scheduled))
	require.True(t, scheduled)
	_, err = db.Exec(ctx, `UPDATE event_outbox SET retry_count=7,next_attempt_at=now() WHERE event_type='1'`)
	require.NoError(t, err)
	// An extended transport outage must retain the same head for retry.
	other.result = errors.New("broker unavailable")
	for i := 0; i < 10; i++ {
		_, err = db.Exec(ctx, `UPDATE event_outbox SET next_attempt_at=now() WHERE event_type='1'`)
		require.NoError(t, err)
		second.publishBatch(ctx)
	}
	var retryable bool
	require.NoError(t, db.QueryRow(ctx, `SELECT retry_count=17 AND failed_at IS NULL FROM event_outbox WHERE event_type='1'`).Scan(&retryable))
	require.True(t, retryable)
	other.result = nil
	_, err = db.Exec(ctx, `UPDATE event_outbox SET next_attempt_at=now() WHERE event_type='1'`)
	require.NoError(t, err)
	second.publishBatch(ctx)
	var remaining int
	require.NoError(t, db.QueryRow(ctx, `SELECT count(*) FROM event_outbox WHERE published_at IS NULL`).Scan(&remaining))
	require.Zero(t, remaining)

	// A record-specific rejection is operator-actionable and preserves order.
	_, err = db.Exec(ctx, `UPDATE event_outbox SET published_at=NULL,next_attempt_at=now(),retry_count=0 WHERE event_type IN ('1','2')`)
	require.NoError(t, err)
	other.result = broker.NewError(broker.ErrMsgSizeTooLarge, "fixture rejected size", false)
	second.publishBatch(ctx)
	var quarantined, ordered bool
	require.NoError(t, db.QueryRow(ctx, `SELECT (SELECT failed_at IS NOT NULL FROM event_outbox WHERE event_type='1'),(SELECT published_at IS NULL AND claim_id IS NULL AND retry_count=0 FROM event_outbox WHERE event_type='2')`).Scan(&quarantined, &ordered))
	require.True(t, quarantined)
	require.True(t, ordered)
}
