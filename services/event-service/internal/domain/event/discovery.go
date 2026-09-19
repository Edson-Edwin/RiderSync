package event

import (
	"context"
	"time"

	"github.com/google/uuid"
)

type DiscoveryParams struct {
	Latitude    float64
	Longitude   float64
	RadiusKm    int
	SearchTerm  string
	Category    string
	EventType   string
	Limit       int
	Cursor      string // Base64 encoded JSON
}

type DiscoveredEvent struct {
	ID             uuid.UUID  `json:"id"`
	Title          string     `json:"title"`
	Description    string     `json:"description"`
	CategoryID     uuid.UUID  `json:"category_id"`
	EventType      string     `json:"event_type"`
	StartAt        time.Time  `json:"start_at"`
	EndAt          *time.Time `json:"end_at,omitempty"`
	LocationName   string     `json:"location_name,omitempty"`
	CoverImageID   *uuid.UUID `json:"cover_image_id,omitempty"`
	DistanceMeters float64    `json:"distance_meters"`
}

type DiscoveryResult struct {
	Data       []DiscoveredEvent `json:"data"`
	NextCursor string            `json:"next_cursor"`
	HasMore    bool              `json:"has_more"`
}

type DiscoveryRepository interface {
	SearchNearby(ctx context.Context, params DiscoveryParams) ([]DiscoveredEvent, error)
}
