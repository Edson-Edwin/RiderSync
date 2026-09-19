package kafka

import (
	"context"
	"log"
	"time"

	"github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/jackc/pgx/v5/pgxpool"
)

type OutboxPublisher struct {
	db       *pgxpool.Pool
	producer *kafka.Producer
	topic    string
}

func NewOutboxPublisher(db *pgxpool.Pool, broker string) (*OutboxPublisher, error) {
	p, err := kafka.NewProducer(&kafka.ConfigMap{
		"bootstrap.servers": broker,
		"client.id":         "event-service-outbox",
		"acks":              "all",
	})
	if err != nil {
		return nil, err
	}
	return &OutboxPublisher{
		db:       db,
		producer: p,
		topic:    "events.integration",
	}, nil
}

func (o *OutboxPublisher) Start(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Println("Stopping outbox publisher...")
			o.producer.Close()
			return
		case <-ticker.C:
			o.publishBatch(ctx)
		}
	}
}

func (o *OutboxPublisher) publishBatch(ctx context.Context) {
	// Lock rows to prevent concurrent workers from picking the same events
	query := `
		SELECT id, aggregate_id, event_type, payload 
		FROM event_outbox 
		WHERE published_at IS NULL AND retry_count < 5
		ORDER BY created_at ASC 
		LIMIT 100 
		FOR UPDATE SKIP LOCKED
	`

	tx, err := o.db.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, query)
	if err != nil {
		return
	}

	var publishedIDs []string

	for rows.Next() {
		var id, aggregateID, eventType string
		var payload []byte
		if err := rows.Scan(&id, &aggregateID, &eventType, &payload); err != nil {
			continue
		}

		err = o.producer.Produce(&kafka.Message{
			TopicPartition: kafka.TopicPartition{Topic: &o.topic, Partition: kafka.PartitionAny},
			Key:            []byte(aggregateID),
			Value:          payload,
			Headers: []kafka.Header{
				{Key: "EventType", Value: []byte(eventType)},
			},
		}, nil)

		if err == nil {
			publishedIDs = append(publishedIDs, id)
		}
	}
	rows.Close()

	if len(publishedIDs) > 0 {
		updateQuery := `UPDATE event_outbox SET published_at = NOW() WHERE id = ANY($1)`
		_, _ = tx.Exec(ctx, updateQuery, publishedIDs)
	}

	tx.Commit(ctx)
}
