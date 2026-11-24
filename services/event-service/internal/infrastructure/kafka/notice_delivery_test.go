package kafka

import (
	"context"
	"errors"
	"os"
	"testing"

	broker "github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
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
	address := os.Getenv("EVENT_OPS_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set EVENT_OPS_TEST_DATABASE_URL to run native PostgreSQL relay checks")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, address)
	require.NoError(t, err)
	defer admin.Close()
	schema := pgx.Identifier{"notice_relay_" + uuid.NewString()[:8]}.Sanitize()
	_, err = admin.Exec(ctx, "CREATE SCHEMA "+schema)
	require.NoError(t, err)
	defer admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(address)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	defer db.Close()
	_, err = db.Exec(ctx, "CREATE TABLE operational_outbox(id uuid PRIMARY KEY,recipient_id uuid,payload jsonb,created_at timestamptz DEFAULT now())")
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
	p.result = nil
	relay.publishNotices(ctx)
	require.Len(t, p.messages, 2)
	for _, message := range p.messages {
		require.Equal(t, "operational.notice", *message.TopicPartition.Topic)
		require.Equal(t, rider.String(), string(message.Key))
		require.Equal(t, notice.String(), string(message.Headers[1].Value))
	}
	require.NoError(t, db.QueryRow(ctx, "SELECT count(*) FROM operational_outbox").Scan(&count))
	require.Zero(t, count)
}
