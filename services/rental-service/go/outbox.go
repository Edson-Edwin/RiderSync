package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
	"github.com/segmentio/kafka-go"
)

func (r *request) event(kind, id, name string, fields map[string]string) error {
	payload, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	return r.exec(`INSERT INTO rental_schema.outbox_events(id,aggregate_type,aggregate_id,event_type,payload)
  VALUES(gen_random_uuid(),$1,$2,$3,$4)`, kind, id, name, string(payload))
}

type publisher interface {
	WriteMessages(context.Context, ...kafka.Message) error
}

func relay(ctx context.Context, db *pgxpool.Pool, writer publisher) {
	for ctx.Err() == nil {
		if err := drain(ctx, db, writer); err != nil && ctx.Err() == nil {
			log.Printf("rental outbox delivery pending (%T)", err)
		}
		platform.Sleep(ctx, 5*time.Second)
	}
}

// Claim the oldest row without skipping a predecessor leased by another
// replica. Claim and acknowledgement commit separately from broker I/O.
func drain(ctx context.Context, db *pgxpool.Pool, writer publisher) error {
	for range 50 {
		lease := uuid.NewString()
		var id, kind, key, payload string
		err := db.QueryRow(ctx, `UPDATE rental_schema.outbox_events
   SET lease_id=$1,lease_until=now()+interval '2 minutes'
   WHERE id=(SELECT id FROM rental_schema.outbox_events ORDER BY created_at,id LIMIT 1)
    AND (lease_until IS NULL OR lease_until<=now())
   RETURNING id,aggregate_type,aggregate_id,payload`, lease).Scan(&id, &kind, &key, &payload)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		send, cancel := context.WithTimeout(ctx, 5*time.Second)
		err = writer.WriteMessages(send, kafka.Message{
			Topic: "rental." + kind + ".events", Key: []byte(key), Value: []byte(payload),
			Headers: []kafka.Header{{Key: "SchemaVersion", Value: []byte("1")}, {Key: "EventID", Value: []byte(id)}},
		})
		pending := send.Err() != nil || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled)
		cancel()
		if err != nil {
			// On a timeout the send can still finish. Let the lease expire.
			if !pending {
				if _, releaseErr := db.Exec(ctx, `UPDATE rental_schema.outbox_events SET lease_id=NULL,lease_until=NULL
     WHERE id=$1 AND lease_id=$2`, id, lease); releaseErr != nil {
					return releaseErr
				}
			}
			return err
		}
		tag, err := db.Exec(ctx, "DELETE FROM rental_schema.outbox_events WHERE id=$1 AND lease_id=$2", id, lease)
		if err != nil || tag.RowsAffected() != 1 {
			return err
		}
	}
	return nil
}
