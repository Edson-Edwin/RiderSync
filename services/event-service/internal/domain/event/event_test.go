package event

import (
	"context"
	"math"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestEvent_Validate(t *testing.T) {
	now := time.Now()
	future := now.Add(2 * time.Hour)
	past := now.Add(-2 * time.Hour)

	tests := []struct {
		name    string
		event   Event
		wantErr bool
	}{
		{
			name: "Valid event",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				EventType:   "FESTIVAL",
				StartAt:     now,
				EndAt:       &future,
				Location: Location{
					Latitude:  40.7128,
					Longitude: -74.0060,
				},
				IsPaid:      true,
				TicketPrice: 100.0,
				Capacity:    intPtr(100),
			},
			wantErr: false,
		},
		{
			name: "Missing title",
			event: Event{
				Description: "Valid Description",
			},
			wantErr: true,
		},
		{
			name: "Title too short",
			event: Event{
				Title:       "Ab",
				Description: "Valid Description",
			},
			wantErr: true,
		},
		{
			name: "Missing description",
			event: Event{
				Title: "Valid Title",
			},
			wantErr: true,
		},
		{
			name: "Invalid event type",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				EventType:   "INVALID",
			},
			wantErr: true,
		},
		{
			name: "End time before start time",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				StartAt:     now,
				EndAt:       &past,
			},
			wantErr: true,
		},
		{
			name: "Negative capacity",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				Capacity:    intPtr(-10),
			},
			wantErr: true,
		},
		{
			name: "Free paid event",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				IsPaid:      true,
				TicketPrice: -5.0,
			},
			wantErr: true,
		},
		{
			name: "Invalid latitude",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				Location: Location{
					Latitude: 100.0,
				},
			},
			wantErr: true,
		},
		{
			name: "Invalid longitude",
			event: Event{
				Title:       "Valid Title",
				Description: "Valid Description",
				Location: Location{
					Longitude: -200.0,
				},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tt.event.Location.LocationName = "Club cafe"
			err := tt.event.Validate()
			if (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestEventRequiresFinitePin(t *testing.T) {
	for _, value := range []float64{math.NaN(), math.Inf(-1), math.Inf(1)} {
		for _, field := range []string{"latitude", "longitude"} {
			e := Event{Title: "Club ride", Description: "Meet before the ride.", Location: Location{LocationName: "Cafe"}}
			if field == "latitude" {
				e.Location.Latitude = value
			} else {
				e.Location.Longitude = value
			}
			err, ok := e.Validate().(*FieldError)
			if !ok || err.Field != field {
				t.Fatalf("expected error for %s=%v, got %v", field, value, err)
			}
		}
	}
}

func intPtr(i int) *int {
	return &i
}

type MockRepository struct {
	events map[uuid.UUID]*Event
}

func NewMockRepository() *MockRepository {
	return &MockRepository{
		events: make(map[uuid.UUID]*Event),
	}
}

func (m *MockRepository) Create(ctx context.Context, e *Event) error {
	m.events[e.ID] = e
	return nil
}

func (m *MockRepository) FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*Event, error) {
	if e, ok := m.events[id]; ok {
		return e, nil
	}
	return nil, nil // Or an error
}

func (m *MockRepository) Update(ctx context.Context, e *Event) error {
	m.events[e.ID] = e
	return nil
}

func (m *MockRepository) Delete(ctx context.Context, id uuid.UUID) error {
	delete(m.events, id)
	return nil
}

func TestMockRepository(t *testing.T) {
	repo := NewMockRepository()
	ctx := context.Background()

	e := &Event{
		ID:    uuid.New(),
		Title: "Test Event",
	}

	err := repo.Create(ctx, e)
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}

	found, err := repo.FindByID(ctx, e.ID, uuid.Nil)
	if err != nil {
		t.Fatalf("FindByID() error = %v", err)
	}
	if found == nil || found.ID != e.ID {
		t.Errorf("FindByID() returned %v, expected %v", found, e)
	}

	e.Title = "Updated Title"
	err = repo.Update(ctx, e)
	if err != nil {
		t.Fatalf("Update() error = %v", err)
	}

	found, _ = repo.FindByID(ctx, e.ID, uuid.Nil)
	if found.Title != "Updated Title" {
		t.Errorf("Expected updated title, got %s", found.Title)
	}

	err = repo.Delete(ctx, e.ID)
	if err != nil {
		t.Fatalf("Delete() error = %v", err)
	}

	found, _ = repo.FindByID(ctx, e.ID, uuid.Nil)
	if found != nil {
		t.Errorf("Expected nil after delete, got %v", found)
	}
}

type MockDiscoveryRepository struct {
	discoveredEvents []DiscoveredEvent
	statsResult      StatsResult
	popularLocations []PopularLocation
}

func (m *MockDiscoveryRepository) SearchNearby(ctx context.Context, params DiscoveryParams) ([]DiscoveredEvent, error) {
	return m.discoveredEvents, nil
}

func (m *MockDiscoveryRepository) GetStats(ctx context.Context, lat, lon float64, radiusKm int) (StatsResult, error) {
	return m.statsResult, nil
}

func (m *MockDiscoveryRepository) GetPopularLocations(ctx context.Context, lat, lon float64, radiusKm int, limit int) ([]PopularLocation, error) {
	return m.popularLocations, nil
}

func TestMockDiscoveryRepository(t *testing.T) {
	repo := &MockDiscoveryRepository{
		statsResult: StatsResult{
			EventsNearby: 10,
		},
	}

	ctx := context.Background()
	stats, err := repo.GetStats(ctx, 0, 0, 50)
	if err != nil {
		t.Fatalf("GetStats() error = %v", err)
	}

	if stats.EventsNearby != 10 {
		t.Errorf("Expected 10 events nearby, got %d", stats.EventsNearby)
	}
}
