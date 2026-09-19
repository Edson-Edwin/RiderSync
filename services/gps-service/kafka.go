package main

import (
	"context"
	"encoding/json"
	"log"
	"os"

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
		MinBytes: 10e3, // 10KB
		MaxBytes: 10e6, // 10MB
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
