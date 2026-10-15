package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sort"
	"sync"
	"time"

	"github.com/segmentio/kafka-go"
)

// Telemetry is latest-state data. Keep one pending update per rider instead of
// retaining an unlimited history during broker outages. Live delivery is separate.
type telemetryWriter interface {
	WriteMessages(context.Context, ...kafka.Message) error
	Close() error
}

type telemetryPublisher struct {
	mu                                       sync.Mutex
	pending                                  map[locationKey]LocationBroadcast
	writer                                   telemetryWriter
	capacity                                 int
	wake                                     chan struct{}
	lastError                                string
	lastRejectionLog                         time.Time
	failures, delivered, coalesced, rejected uint64
}

type telemetryStatus struct {
	Pending   int    `json:"pending"`
	Failures  uint64 `json:"failures"`
	Delivered uint64 `json:"delivered"`
	Coalesced uint64 `json:"coalesced"`
	Rejected  uint64 `json:"rejected"`
	LastError string `json:"last_error,omitempty"`
}

func newTelemetryPublisher(writer telemetryWriter, capacity int) *telemetryPublisher {
	return &telemetryPublisher{writer: writer, capacity: capacity, pending: make(map[locationKey]LocationBroadcast), wake: make(chan struct{}, 1)}
}

func (p *telemetryPublisher) Enqueue(msg LocationBroadcast) error {
	if p.writer == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	key := locationKey{msg.RideID, msg.UserID}
	if old, ok := p.pending[key]; ok {
		if !isNewerLocation(msg, old) {
			return nil
		}
		p.coalesced++
	} else if len(p.pending) >= p.capacity {
		p.rejected++
		if time.Since(p.lastRejectionLog) > 5*time.Second {
			p.lastRejectionLog = time.Now()
			log.Print("[WARN] Kafka telemetry queue is full; live sharing continues, additional telemetry is rejected")
		}
		return errors.New("telemetry queue capacity reached")
	}
	p.pending[key] = msg
	select {
	case p.wake <- struct{}{}:
	default:
	}
	return nil
}

func (p *telemetryPublisher) Status() telemetryStatus {
	p.mu.Lock()
	defer p.mu.Unlock()
	return telemetryStatus{len(p.pending), p.failures, p.delivered, p.coalesced, p.rejected, p.lastError}
}

func (p *telemetryPublisher) publishBatch(ctx context.Context) error {
	p.mu.Lock()
	batch := make([]LocationBroadcast, 0, 64)
	for _, msg := range p.pending {
		batch = append(batch, msg)
		if len(batch) == 64 {
			break
		}
	}
	p.mu.Unlock()
	if len(batch) == 0 {
		return nil
	}
	sort.Slice(batch, func(i, j int) bool { return batch[i].Timestamp.Before(batch[j].Timestamp) })
	messages := make([]kafka.Message, 0, len(batch))
	for _, msg := range batch {
		payload, err := json.Marshal(msg)
		if err != nil {
			return err
		}
		messages = append(messages, kafka.Message{Key: []byte(msg.RideID), Value: payload})
	}
	sendCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	err := p.writer.WriteMessages(sendCtx, messages...)
	p.mu.Lock()
	defer p.mu.Unlock()
	if err != nil {
		p.failures++
		if p.lastError == "" {
			log.Printf("[WARN] Kafka telemetry delivery unavailable: %v", err)
		}
		p.lastError = "broker delivery failed; latest updates pending retry"
		return err
	}
	if p.lastError != "" {
		log.Print("[INFO] Kafka telemetry delivery recovered")
	}
	p.lastError = ""
	p.delivered += uint64(len(batch))
	for _, msg := range batch {
		key := locationKey{msg.RideID, msg.UserID}
		// A successful older send must never remove a newer update queued in flight.
		if current, ok := p.pending[key]; ok && current == msg {
			delete(p.pending, key)
		}
	}
	return nil
}

func (p *telemetryPublisher) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-p.wake:
		}
		for p.Status().Pending > 0 {
			if ctx.Err() != nil {
				return
			}
			if err := p.publishBatch(ctx); err != nil {
				// New GPS updates may replace pending values during this backoff, but
				// must not turn an outage into retries at the incoming update rate.
				timer := time.NewTimer(time.Second)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
		}
	}
}

func (p *telemetryPublisher) Flush(ctx context.Context) error {
	for p.Status().Pending > 0 {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := p.publishBatch(ctx); err != nil {
			return err
		}
	}
	return nil
}
