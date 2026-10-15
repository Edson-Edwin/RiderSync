package kafka

import (
	broker "github.com/confluentinc/confluent-kafka-go/v2/kafka"
	"testing"
)

// Kafka 4 SCRAM requires librdkafka 2.6.1 or newer. Check the linked library,
// not the system package: our Docker build uses the Go module's bundled binary.
func TestLinkedKafkaLibrarySupportsKafka4SCRAM(t *testing.T) {
	version, name := broker.LibraryVersion()
	if version < 0x02060100 {
		t.Fatalf("Kafka 4 SCRAM requires librdkafka >= 2.6.1; linked %s", name)
	}
}
