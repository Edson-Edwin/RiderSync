package kafka

import (
	"context"
	"errors"

	"testing"

	broker "github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/google/uuid"

	"github.com/stretchr/testify/require"
)

type noticeRecorder struct {
	result   error
	messages []*broker.Message
}

func (p *noticeRecorder) Produce(message *broker.Message, delivery chan broker.Event) error {
	p.messages = append(p.messages, message)
	message.TopicPartition.Error = p.result
	delivery <- message
	return nil
}
func (*noticeRecorder) Events() chan broker.Event { return nil }
func (*noticeRecorder) Close()                    {}

func TestOperationalNoticeRelayTargetsRecipientAndWaitsForBroker(t *testing.T) {
	ctx := context.Background()
	db, cleanup := setupTestDB(t)
	defer cleanup()
	_, err := db.Exec(ctx, "CREATE TABLE operational_outbox(id uuid PRIMARY KEY,recipient_id uuid,payload jsonb,created_at timestamptz DEFAULT now(),claim_id uuid,failed_at timestamptz,retry_count integer default 0,next_attempt_at timestamptz default '-infinity')")
	require.NoError(t, err)
	notice, rider := uuid.New(), uuid.New()
	_, err = db.Exec(ctx, `INSERT INTO operational_outbox(id,recipient_id,payload) VALUES($1,$2,jsonb_build_object('kind','EVENT_PROMOTED','notice_id',$1::uuid))`, notice, rider)
	require.NoError(t, err)
	p := &noticeRecorder{result: errors.New("broker offline")}
	relay := &OutboxPublisher{db: db, producer: p}
	relay.publishNotices(ctx)
	var count int
	require.NoError(t, db.QueryRow(ctx, "SELECT count(*) FROM operational_outbox").Scan(&count))
	require.Equal(t, 1, count)
	_, err = db.Exec(ctx, "UPDATE operational_outbox SET next_attempt_at=now()")
	require.NoError(t, err)
	p.result = nil
	relay.publishNotices(ctx)
	require.Len(t, p.messages, 2)
	for _, message := range p.messages {
		require.Equal(t, "operational.notice", *message.TopicPartition.Topic)
		require.Equal(t, rider.String(), string(message.Key))
		headers := map[string]string{}
		for _, h := range message.Headers {
			headers[h.Key] = string(h.Value)
		}
		require.Equal(t, notice.String(), headers["EventID"])
		require.Equal(t, "1", headers["SchemaVersion"])
	}
	require.NoError(t, db.QueryRow(ctx, "SELECT count(*) FROM operational_outbox").Scan(&count))
	require.Zero(t, count)
}
