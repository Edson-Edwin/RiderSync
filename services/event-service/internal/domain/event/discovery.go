package event

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

var ErrInvalidCursor = errors.New("invalid cursor for the selected sort")

// SortOption defines valid sort options for event discovery
type SortOption string

const (
	SortDateAsc     SortOption = "date_asc"
	SortDateDesc    SortOption = "date_desc"
	SortDistanceAsc SortOption = "distance_asc"
	SortDistanceDsc SortOption = "distance_desc"
	SortNewest      SortOption = "newest"
	SortPopular     SortOption = "popular"
)

// DiscoveryParams encapsulates all parameters for event discovery/search
type DiscoveryParams struct {
	// Geolocation (optional — world search if not provided)
	Latitude    float64
	Longitude   float64
	HasLocation bool

	// Radius in kilometers (default: 50, max: 500)
	RadiusKm int

	// Full-text search term
	SearchTerm string

	// Category filter (e.g. "FESTIVAL", "MEETUP")
	Category string

	// Date range filter
	StartDate *time.Time
	EndDate   *time.Time

	// Sorting
	Sort SortOption

	// Pagination
	Limit  int
	Cursor string // Base64 encoded JSON cursor
	Page   *int   // Optional zero-based numbered pagination; cursor mode is preserved.

	// Optional: authenticated user ID (for is_joined / is_bookmarked)
	UserID uuid.UUID
}

// DiscoveredEvent is the enriched read model returned from discovery queries
type DiscoveredEvent struct {
	IsPaid            bool       `json:"is_paid"`
	TicketPrice       float64    `json:"ticket_price"`
	Currency          *string    `json:"currency"`
	TicketPriceMinor  *int64     `json:"ticket_price_minor"`
	CheckoutAvailable bool       `json:"checkout_available"`
	RefundAvailable   bool       `json:"refund_available"`
	ID                uuid.UUID  `json:"id"`
	Title             string     `json:"title"`
	Description       string     `json:"description"`
	CategoryID        uuid.UUID  `json:"category_id"`
	EventType         string     `json:"event_type"`
	StartAt           time.Time  `json:"start_at"`
	EndAt             *time.Time `json:"end_at,omitempty"`
	LocationName      string     `json:"location_name,omitempty"`
	City              string     `json:"city,omitempty"`
	State             string     `json:"state,omitempty"`
	Country           string     `json:"country,omitempty"`
	Address           string     `json:"address,omitempty"`
	Latitude          float64    `json:"latitude"`
	Longitude         float64    `json:"longitude"`
	CoverImageURL     *string    `json:"cover_image_url,omitempty"`
	CoverImageID      *uuid.UUID `json:"cover_image_id,omitempty"`
	AttendeeCount     int        `json:"attendee_count"`
	Capacity          *int       `json:"capacity,omitempty"`
	DistanceMeters    float64    `json:"distance_meters"`
	DistanceKm        float64    `json:"distance_km"`
	IsJoined          bool       `json:"is_joined"`
	IsBookmarked      bool       `json:"is_bookmarked"`
	CreatorID         uuid.UUID  `json:"creator_id"`
	CreatedAt         time.Time  `json:"created_at"`
}

// DiscoveryResult is the paginated response from discovery
type DiscoveryResult struct {
	Data       []DiscoveredEvent `json:"data"`
	NextCursor string            `json:"next_cursor"`
	HasMore    bool              `json:"has_more"`
	Total      int               `json:"total,omitempty"`
	TotalPages *int              `json:"total_pages,omitempty"`
}

// StatsResult holds dynamic statistics for the sidebar
type StatsResult struct {
	EventsNearby    int `json:"events_nearby"`
	SearchRadiusKm  int `json:"search_radius_km"`
	EventsThisMonth int `json:"events_this_month"`
}

// PopularLocation represents a city with its event count
type PopularLocation struct {
	City           string  `json:"city"`
	EventCount     int     `json:"event_count"`
	DistanceMeters float64 `json:"distance_meters,omitempty"`
	DistanceKm     float64 `json:"distance_km,omitempty"`
	CoverImageURL  string  `json:"cover_image_url,omitempty"`
}

// DiscoveryRepository defines the interface for the discovery data layer
type DiscoveryRepository interface {
	SearchNearby(ctx context.Context, params DiscoveryParams) ([]DiscoveredEvent, error)
	CountNearby(ctx context.Context, params DiscoveryParams) (int, error)
	GetStats(ctx context.Context, lat, lon float64, radiusKm int) (StatsResult, error)
	GetPopularLocations(ctx context.Context, lat, lon float64, radiusKm int, limit int) ([]PopularLocation, error)
}
