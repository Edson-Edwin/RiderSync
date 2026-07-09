package kafka

import (
	"context"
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
	// At-least-once delivery: never hold a pool connection during broker I/O.
	// Duplicate delivery after an ack/DB crash is possible; IDs are sent in headers.
	const query = `
		SELECT id, aggregate_id, event_type, payload 
		FROM event_outbox 
		WHERE published_at IS NULL
		ORDER BY created_at ASC 
		LIMIT 50
	`

	o.deliverBatch(ctx, query, o.topic, "UPDATE event_outbox SET published_at=NOW() WHERE id=$1 AND published_at IS NULL")
}

func (o *OutboxPublisher) publishNotices(ctx context.Context) {
	const query = `SELECT id,recipient_id,payload->>'kind',payload FROM operational_outbox ORDER BY created_at,id LIMIT 20`
	o.deliverBatch(ctx, query, "operational.notice", "DELETE FROM operational_outbox WHERE id=$1")
}

func (o *OutboxPublisher) deliverBatch(ctx context.Context, query, topic, acknowledge string) {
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
		delivery := make(chan kafka.Event, 1)
		err = o.producer.Produce(&kafka.Message{
			TopicPartition: kafka.TopicPartition{Topic: &topic, Partition: kafka.PartitionAny},
			Key:            []byte(event.aggregateID),
			Value:          event.payload,
			Headers: []kafka.Header{
				{Key: "EventType", Value: []byte(event.eventType)},
				{Key: "EventID", Value: []byte(event.id)},
			},
		}, delivery)
		if err != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case delivered := <-delivery:
			message, ok := delivered.(*kafka.Message)
			if !ok || message.TopicPartition.Error != nil {
				return
			}
			if _, err := o.db.Exec(ctx, acknowledge, event.id); err != nil {
				return
			}
		case <-time.After(6 * time.Second):
			return
		}
	}
}
