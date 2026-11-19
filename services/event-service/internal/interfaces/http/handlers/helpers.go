package handlers

import (
	"bytes"
	"encoding/json"
	"errors"
	"regexp"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/ridersync/event-service/internal/domain/event"
)

// time.Parse accepts some invalid RFC 3339 inputs, including a 24-hour offset.
var eventTimestamp = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$`)

func decodeEventTime(raw json.RawMessage, field string) (*time.Time, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		if field == "end_at" {
			return nil, nil
		}
		return nil, &event.FieldError{Field: field, Message: "Start is required."}
	}

	var value string
	if err := json.Unmarshal(raw, &value); err == nil && eventTimestamp.MatchString(value) {
		if t, err := time.Parse(time.RFC3339, value); err == nil {
			// pgx stores timestamptz at microsecond precision. Validate and
			// return the same instant that a subsequent read will see.
			t = t.UTC().Truncate(time.Microsecond)
			if t.Year() >= 1 && t.Year() <= 9999 {
				return &t, nil
			}
		}
	}
	return nil, &event.FieldError{Field: field, Message: "Enter a valid RFC 3339 timestamp with a timezone offset or Z."}
}

func decodeCapacity(raw json.RawMessage) (*int, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	var value int
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, &event.FieldError{Field: "capacity", Message: "Enter a whole number or choose unlimited capacity."}
	}
	return &value, nil
}

func writeEventError(c *gin.Context, status int, err error) {
	body := gin.H{"error": err.Error()}
	var fieldErr *event.FieldError
	if errors.As(err, &fieldErr) {
		body["field"] = fieldErr.Field
	}
	c.JSON(status, body)
}
