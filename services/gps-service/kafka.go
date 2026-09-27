package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"time"

	"github.com/segmentio/kafka-go"
)

func startKafkaConsumer() {
	broker := os.Getenv("KAFKA_BROKER")
	if broker == "" {
		broker = "localhost:9092"
	}

	reader := kafka.NewReader(kafka.ReaderConfig{
		Brokers:  []string{broker},
		Topic:    "ride-telemetry",
		GroupID:  "gps-service-geo-engine",
		MinBytes: 1e3,  // 1KB — GPS location payloads are ~200 bytes each; 1KB is plenty
		MaxBytes: 64e3, // 64KB — was 10MB; prevents allocating 10MB buffers for tiny messages
		MaxWait:  500 * time.Millisecond, // Avoid busy-polling when topic is quiet
	})

	log.Printf("[INFO] Starting Kafka Consumer on %s for topic ride-telemetry", broker)

	for {
		m, err := reader.ReadMessage(context.Background())
		if err != nil {
			log.Printf("[ERROR] Kafka consumer read error: %v", err)
			continue
		}

		var loc LocationUpdate
		if err := json.Unmarshal(m.Value, &loc); err != nil {
			log.Printf("[WARN] Failed to unmarshal Kafka message: %v", err)
			continue
		}

		if err := store.SaveLocation(context.Background(), loc); err != nil {
			log.Printf("[WARN] Failed to save location from Kafka: %v", err)
		}
	}
}
