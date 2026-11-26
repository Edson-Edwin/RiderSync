package kafka

import (
	"context"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"log"
	"os"
	"time"

	"github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/jackc/pgx/v5/pgxpool"
)

type OutboxPublisher struct {
	db       *pgxpool.Pool
	producer eventProducer
	topic    string
}

type eventProducer interface {
	Produce(*kafka.Message, chan kafka.Event) error
	Events() chan kafka.Event
	Close()
}

func NewOutboxPublisher(db *pgxpool.Pool, broker string) (*OutboxPublisher, error) {
	config := kafka.ConfigMap{
		"bootstrap.servers":            broker,
		"client.id":                    "event-service-outbox",
		"acks":                         "all",
		"enable.idempotence":           true,
		"delivery.timeout.ms":          5000,
		"queue.buffering.max.messages": 100,
		"queue.buffering.max.kbytes":   1024,
	}
	if protocol := os.Getenv("KAFKA_SECURITY_PROTOCOL"); protocol != "" {
		config["security.protocol"] = protocol
	}
	if mechanism := os.Getenv("KAFKA_SASL_MECHANISM"); mechanism != "" {
		config["sasl.mechanism"] = mechanism
		config["sasl.username"] = os.Getenv("KAFKA_USERNAME")
		config["sasl.password"] = os.Getenv("KAFKA_PASSWORD")
	}
	if certificate := os.Getenv("KAFKA_CA_PEM"); certificate != "" {
		config["ssl.ca.pem"] = certificate
	}
	p, err := kafka.NewProducer(&config)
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
	publishNotices := os.Getenv("NOTICE_TRANSPORT") != "shared-db"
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
			if publishNotices {
				o.publishNotices(ctx)
			}
		case event := <-o.producer.Events():
			if err, ok := event.(kafka.Error); ok {
				log.Printf("Kafka producer: %v", err)
			}
		}
	}
}

func (o *OutboxPublisher) publishBatch(ctx context.Context) {
	o.deliverBatch(ctx, "event_outbox", "aggregate_id", "event_type", "published_at IS NULL", o.topic, "UPDATE event_outbox SET published_at=now(),claim_id=NULL WHERE id=$1 AND claim_id=$2", 50)
}

func (o *OutboxPublisher) publishNotices(ctx context.Context) {
	o.deliverBatch(ctx, "operational_outbox", "recipient_id", "payload->>'kind'", "TRUE", "operational.notice", "DELETE FROM operational_outbox WHERE id=$1 AND claim_id=$2", 20)
}

// Claim only the head of each aggregate. A quarantined item keeps later events
// for its own aggregate in order while other aggregates continue independently.
// SQL identifiers and predicates are fixed at the two callers above.
func (o *OutboxPublisher) deliverBatch(ctx context.Context, table, group, kind, pending, topic, ack string, limit int) {
	claimSQL := fmt.Sprintf(`WITH candidate AS (
    SELECT q.id FROM %[1]s q WHERE %[4]s AND failed_at IS NULL AND next_attempt_at <= now()
    AND NOT EXISTS (SELECT 1 FROM %[1]s earlier WHERE earlier.%[2]s=q.%[2]s AND %[4]s AND (earlier.created_at,earlier.id)<(q.created_at,q.id))
    ORDER BY q.created_at,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED)
    UPDATE %[1]s q SET claim_id=$1,next_attempt_at=clock_timestamp()+interval '30 seconds'
    FROM candidate WHERE q.id=candidate.id RETURNING q.id,q.%[2]s,q.%[3]s,q.payload`, table, group, kind, pending)
	failSQL := fmt.Sprintf(`UPDATE %s SET claim_id=NULL,retry_count=retry_count+1,
    next_attempt_at=clock_timestamp()+make_interval(secs=>least(900,power(2,least(retry_count,10))::int)),
    failed_at=CASE WHEN $3 THEN clock_timestamp() END
    WHERE id=$1 AND claim_id=$2`, table)
	for i := 0; i < limit && ctx.Err() == nil; i++ {
		var id, aggregate, eventType string
		var payload []byte
		claim := uuid.New()
		err := o.db.QueryRow(ctx, claimSQL, claim).Scan(&id, &aggregate, &eventType, &payload)
		if err == pgx.ErrNoRows {
			return
		}
		if err != nil {
			log.Printf("Cannot claim pending %s item: %v", table, err)
			return
		}
		msg := &kafka.Message{
			TopicPartition: kafka.TopicPartition{Topic: &topic, Partition: kafka.PartitionAny},
			Key:            []byte(aggregate),
			Value:          payload,
			Headers: []kafka.Header{
				{Key: "EventType", Value: []byte(eventType)},
				{Key: "EventID", Value: []byte(id)},
				{Key: "SchemaVersion", Value: []byte("1")},
			},
		}
		deliveryErr := o.deliver(ctx, msg)
		if ctx.Err() != nil {
			// Leave the short claim lease in place on shutdown. Another worker
			// may retry an ambiguous acknowledgement with the same EventID.
			return
		}
		if deliveryErr == nil {
			_, err = o.db.Exec(ctx, ack, id, claim)
		} else {
			var rejected kafka.Error
			quarantine := errors.As(deliveryErr, &rejected) &&
				(rejected.Code() == kafka.ErrMsgSizeTooLarge || rejected.Code() == kafka.ErrInvalidMsgSize)
			_, err = o.db.Exec(ctx, failSQL, id, claim, quarantine)
			if quarantine && err == nil {
				log.Printf("Quarantined %s item %s: record size rejected", table, id)
			}
		}
		if err != nil {
			log.Printf("Cannot finalize %s delivery: %v", table, err)
			return
		}
	}
}

func (o *OutboxPublisher) deliver(ctx context.Context, msg *kafka.Message) error {
	delivery := make(chan kafka.Event, 1)
	if err := o.producer.Produce(msg, delivery); err != nil {
		return err
	}
	timer := time.NewTimer(6 * time.Second)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return context.DeadlineExceeded
	case report := <-delivery:
		ack, ok := report.(*kafka.Message)
		if !ok || ack == nil {
			return errors.New("broker acknowledgement missing")
		}
		return ack.TopicPartition.Error
	}
}
