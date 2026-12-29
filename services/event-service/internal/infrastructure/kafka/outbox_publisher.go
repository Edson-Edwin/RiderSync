package kafka

import (
	"context"
	"log"
	"os"
	"time"

	"github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"github.com/google/uuid"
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
		case event := <-o.producer.Events():
			if err, ok := event.(kafka.Error); ok {
				log.Printf("Kafka producer: %v", err)
			}
		}
	}
}

func (o *OutboxPublisher) publishBatch(ctx context.Context) {
	// At-least-once delivery: never hold a pool connection during broker I/O.
	// Duplicate delivery after an ack/DB crash is possible; IDs are sent in headers.
	query := `
		SELECT id, aggregate_id, event_type, payload 
		FROM event_outbox 
		WHERE published_at IS NULL
		ORDER BY created_at, id
		LIMIT 50
	`

	rows, err := o.db.Query(ctx, query)
	if err != nil {
		return
	}

	type pending struct {
		id, aggregateID, eventType string
		payload                    []byte
	}
	var events []pending
	for rows.Next() {
		var event pending
		if err := rows.Scan(&event.id, &event.aggregateID, &event.eventType, &event.payload); err != nil {
			rows.Close()
			return
		}
		events = append(events, event)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return
	}
	for _, event := range events {
		lease := uuid.New()
		claim, err := o.db.Exec(ctx, `UPDATE event_outbox
			SET lease_id=$2, lease_until=now()+interval '2 minutes'
			WHERE id=$1 AND published_at IS NULL AND (lease_until IS NULL OR lease_until<=now())`, event.id, lease)
		if err != nil || claim.RowsAffected() == 0 {
			return
		}
		// Release on a definitive broker failure so the next tick can retry.
		// A timeout or stopped process leaves the lease to expire.
		release := func() {
			_, err := o.db.Exec(ctx, `UPDATE event_outbox SET lease_id=NULL,lease_until=NULL
				WHERE id=$1 AND lease_id=$2`, event.id, lease)
			if err != nil {
				log.Print("Could not release event delivery lease")
			}
		}
		delivery := make(chan kafka.Event, 1)
		err = o.producer.Produce(&kafka.Message{
			TopicPartition: kafka.TopicPartition{Topic: &o.topic, Partition: kafka.PartitionAny},
			Key:            []byte(event.aggregateID),
			Value:          event.payload,
			Headers: []kafka.Header{
				{Key: "EventType", Value: []byte(event.eventType)},
				{Key: "EventID", Value: []byte(event.id)},
				{Key: "SchemaVersion", Value: []byte("1")},
			},
		}, delivery)
		if err != nil {
			release()
			return
		}
		select {
		case <-ctx.Done():
			return
		case delivered := <-delivery:
			message, ok := delivered.(*kafka.Message)
			if !ok || message.TopicPartition.Error != nil {
				release()
				return
			}
			if _, err := o.db.Exec(ctx, `UPDATE event_outbox SET published_at=NOW(), lease_id=NULL, lease_until=NULL WHERE id=$1 AND lease_id=$2`, event.id, lease); err != nil {
				return
			}
		case <-time.After(6 * time.Second):
			return
		}
	}
}
