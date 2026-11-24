package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"

	domain "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// MockEventService mocks application.EventService
type MockEventService struct {
	CreateEventFunc func(ctx context.Context, e *domain.Event) error
	GetEventFunc    func(ctx context.Context, id, userID uuid.UUID) (*domain.Event, error)
	UpdateEventFunc func(ctx context.Context, e *domain.Event) error
	DeleteEventFunc func(ctx context.Context, id uuid.UUID) error
}

func (m *MockEventService) Publish(ctx context.Context, _ domain.Publication, draft domain.BuildDraft) (*domain.Event, error) {
	e, err := draft()
	if err != nil {
		return nil, err
	}
	if m.CreateEventFunc != nil {
		return e, m.CreateEventFunc(ctx, e)
	}
	return e, nil
}

func (m *MockEventService) GetEvent(ctx context.Context, id, userID uuid.UUID) (*domain.Event, error) {
	if m.GetEventFunc != nil {
		return m.GetEventFunc(ctx, id, userID)
	}
	return nil, errors.New("not found")
}

func (m *MockEventService) UpdateEvent(ctx context.Context, _ *domain.Event, e *domain.Event) error {
	if m.UpdateEventFunc != nil {
		return m.UpdateEventFunc(ctx, e)
	}
	return nil
}

func (m *MockEventService) DeleteEvent(ctx context.Context, id uuid.UUID) error {
	if m.DeleteEventFunc != nil {
		return m.DeleteEventFunc(ctx, id)
	}
	return nil
}

func setupEventRouter(svc *MockEventService, userID uuid.UUID) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()

	// Mock auth middleware
	r.Use(func(c *gin.Context) {
		if userID != uuid.Nil {
			c.Set(middleware.UserIDKey, userID)
		}
		c.Next()
	})

	handler := NewEventHandler(svc)
	r.POST("/events", handler.CreateEvent)
	r.GET("/events/:id", handler.GetEvent)
	r.PATCH("/events/:id", handler.UpdateEvent)
	r.DELETE("/events/:id", handler.DeleteEvent)
	return r
}

func TestCreateEvent(t *testing.T) {
	userID := uuid.New()
	future := time.Now().Add(24 * time.Hour)

	testCases := []struct {
		name           string
		userID         uuid.UUID
		reqBody        interface{}
		mockCreate     func(ctx context.Context, e *domain.Event) error
		expectedStatus int
	}{
		{
			name:   "Success",
			userID: userID,
			reqBody: map[string]any{
				"title":         "Awesome Concert",
				"description":   "Best concert ever seen in the city",
				"event_type":    "CONCERT",
				"start_at":      future,
				"location_name": "Stadium",
				"latitude":      40.7128,
				"longitude":     -74.0060,
			},
			mockCreate: func(ctx context.Context, e *domain.Event) error {
				e.ID = uuid.New()
				return nil
			},
			expectedStatus: http.StatusCreated,
		},
		{
			name:           "Unauthorized",
			userID:         uuid.Nil,
			reqBody:        CreateEventRequest{},
			expectedStatus: http.StatusUnauthorized,
		},
		{
			name:   "Invalid EventType",
			userID: userID,
			reqBody: map[string]any{
				"title":         "Awesome Concert",
				"description":   "Best concert ever seen in the city",
				"event_type":    "INVALID",
				"start_at":      future,
				"location_name": "Stadium",
				"latitude":      40.7128,
				"longitude":     -74.0060,
			},
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:   "Service Error",
			userID: userID,
			reqBody: map[string]any{
				"title":         "Awesome Concert",
				"description":   "Best concert ever seen in the city",
				"event_type":    "CONCERT",
				"start_at":      future,
				"location_name": "Stadium",
				"latitude":      40.7128,
				"longitude":     -74.0060,
			},
			mockCreate: func(ctx context.Context, e *domain.Event) error {
				return errors.New("service error")
			},
			expectedStatus: http.StatusUnprocessableEntity,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &MockEventService{CreateEventFunc: tc.mockCreate}
			r := setupEventRouter(svc, tc.userID)

			body, _ := json.Marshal(tc.reqBody)
			req, _ := http.NewRequest(http.MethodPost, "/events", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()

			r.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
		})
	}
}

func TestGetEvent(t *testing.T) {
	userID := uuid.New()
	eventID := uuid.New()

	testCases := []struct {
		name           string
		eventID        string
		mockGet        func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error)
		expectedStatus int
	}{
		{
			name:    "Success",
			eventID: eventID.String(),
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return &domain.Event{ID: id, Title: "Test Event"}, nil
			},
			expectedStatus: http.StatusOK,
		},
		{
			name:           "Invalid ID format",
			eventID:        "not-a-uuid",
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:    "Not Found",
			eventID: eventID.String(),
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return nil, errors.New("not found")
			},
			expectedStatus: http.StatusNotFound,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &MockEventService{GetEventFunc: tc.mockGet}
			r := setupEventRouter(svc, userID)

			req, _ := http.NewRequest(http.MethodGet, "/events/"+tc.eventID, nil)
			w := httptest.NewRecorder()

			r.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
		})
	}
}

func TestEventDetailReportsWaitlistAvailability(t *testing.T) {
	owner := uuid.New()
	rider := uuid.New()
	capacity := 1
	for _, scenario := range []struct {
		name                   string
		user                   uuid.UUID
		visibility             domain.Visibility
		status                 domain.Status
		age                    time.Duration
		paid, rejected, capped bool
		wantOpen, wantWaitlist bool
	}{
		{name: "signed-out public full", visibility: domain.VisibilityPublic, status: domain.StatusPublished, age: time.Hour, capped: true, wantOpen: true, wantWaitlist: true},
		{name: "unlimited", user: rider, visibility: domain.VisibilityUnlisted, status: domain.StatusPublished, age: time.Hour, wantOpen: true},
		{name: "private waiting guest", user: rider, visibility: domain.VisibilityPrivate, status: domain.StatusPublished, age: time.Hour, capped: true},
		{name: "private owner", user: owner, visibility: domain.VisibilityPrivate, status: domain.StatusPublished, age: time.Hour, capped: true, wantOpen: true, wantWaitlist: true},
		{name: "paid", user: rider, visibility: domain.VisibilityPublic, status: domain.StatusPublished, age: time.Hour, paid: true, capped: true},
		{name: "event started", user: rider, visibility: domain.VisibilityPublic, status: domain.StatusPublished, age: -time.Hour, capped: true},
		{name: "cancelled", user: rider, visibility: domain.VisibilityPublic, status: domain.StatusCancelled, age: time.Hour, capped: true},
		{name: "organizer declined", user: rider, visibility: domain.VisibilityPublic, status: domain.StatusPublished, age: time.Hour, rejected: true, capped: true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			id := uuid.New()
			e := &domain.Event{ID: id, CreatorID: owner, Visibility: scenario.visibility, Status: scenario.status,
				StartAt: time.Now().Add(scenario.age), IsPaid: scenario.paid, AttendeeCount: 1}
			if scenario.capped {
				e.Capacity = &capacity
			}
			if scenario.rejected {
				e.RSVPStatus = "REJECTED"
			}
			svc := &MockEventService{GetEventFunc: func(context.Context, uuid.UUID, uuid.UUID) (*domain.Event, error) { return e, nil }}
			router := setupEventRouter(svc, scenario.user)
			reply := httptest.NewRecorder()
			router.ServeHTTP(reply, httptest.NewRequest(http.MethodGet, "/events/"+id.String(), nil))
			assert.Equal(t, http.StatusOK, reply.Code)
			assert.Contains(t, reply.Header().Get("Cache-Control"), "no-store")
			var data map[string]any
			if assert.NoError(t, json.Unmarshal(reply.Body.Bytes(), &data)) {
				assert.Equal(t, scenario.wantOpen, data["registration_open"])
				assert.Equal(t, scenario.wantWaitlist, data["waitlist_available"])
				assert.Equal(t, e.RSVPStatus, data["rsvp_status"])
			}
		})
	}
}

func TestUpdateEvent(t *testing.T) {
	creatorID := uuid.New()
	otherUserID := uuid.New()
	eventID := uuid.New()

	testCases := []struct {
		name           string
		userID         uuid.UUID
		eventID        string
		reqBody        interface{}
		mockGet        func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error)
		mockUpdate     func(ctx context.Context, e *domain.Event) error
		expectedStatus int
	}{
		{
			name:    "Success",
			userID:  creatorID,
			eventID: eventID.String(),
			reqBody: map[string]any{
				"title": "Updated Title",
			},
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return &domain.Event{ID: id, CreatorID: creatorID, Title: "Old Title"}, nil
			},
			mockUpdate: func(ctx context.Context, e *domain.Event) error {
				return nil
			},
			expectedStatus: http.StatusOK,
		},
		{
			name:           "Unauthorized",
			userID:         uuid.Nil,
			eventID:        eventID.String(),
			expectedStatus: http.StatusUnauthorized,
		},
		{
			name:    "Forbidden - Not Creator",
			userID:  otherUserID,
			eventID: eventID.String(),
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return &domain.Event{ID: id, CreatorID: creatorID}, nil
			},
			expectedStatus: http.StatusForbidden,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &MockEventService{GetEventFunc: tc.mockGet, UpdateEventFunc: tc.mockUpdate}
			r := setupEventRouter(svc, tc.userID)

			body, _ := json.Marshal(tc.reqBody)
			req, _ := http.NewRequest(http.MethodPatch, "/events/"+tc.eventID, bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()

			r.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
		})
	}
}

func TestDeleteEvent(t *testing.T) {
	creatorID := uuid.New()
	otherUserID := uuid.New()
	eventID := uuid.New()

	testCases := []struct {
		name           string
		userID         uuid.UUID
		eventID        string
		mockGet        func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error)
		mockDelete     func(ctx context.Context, id uuid.UUID) error
		expectedStatus int
	}{
		{
			name:    "Success",
			userID:  creatorID,
			eventID: eventID.String(),
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return &domain.Event{ID: id, CreatorID: creatorID}, nil
			},
			mockDelete: func(ctx context.Context, id uuid.UUID) error {
				return nil
			},
			expectedStatus: http.StatusOK,
		},
		{
			name:    "Forbidden",
			userID:  otherUserID,
			eventID: eventID.String(),
			mockGet: func(ctx context.Context, id, uID uuid.UUID) (*domain.Event, error) {
				return &domain.Event{ID: id, CreatorID: creatorID}, nil
			},
			expectedStatus: http.StatusForbidden,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &MockEventService{GetEventFunc: tc.mockGet, DeleteEventFunc: tc.mockDelete}
			r := setupEventRouter(svc, tc.userID)

			req, _ := http.NewRequest(http.MethodDelete, "/events/"+tc.eventID, nil)
			w := httptest.NewRecorder()

			r.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
		})
	}
}

// A range can become open-ended without making an omitted PATCH field destructive.
func TestUpdateEventEndDate(t *testing.T) {
	creatorID, eventID := uuid.New(), uuid.New()
	original := time.Date(2027, 1, 16, 18, 0, 0, 0, time.UTC)
	next := time.Date(2027, 1, 17, 18, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, body string
		want       *time.Time
		status     int
	}{
		{"omitted preserves end", `{}`, &original, http.StatusOK},
		{"null clears end", `{"end_at":null}`, nil, http.StatusOK},
		{"timestamp updates end", `{"end_at":"2027-01-17T18:00:00Z"}`, &next, http.StatusOK},
		{"invalid timestamp rejected", `{"end_at":"invalid"}`, nil, http.StatusBadRequest},
		{"wrong type rejected", `{"end_at":42}`, nil, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			updated := false
			svc := &MockEventService{
				GetEventFunc: func(context.Context, uuid.UUID, uuid.UUID) (*domain.Event, error) {
					return &domain.Event{ID: eventID, CreatorID: creatorID, EndAt: &original}, nil
				},
				UpdateEventFunc: func(_ context.Context, event *domain.Event) error {
					updated = true
					assert.Equal(t, tc.want, event.EndAt)
					return nil
				},
			}
			r := setupEventRouter(svc, creatorID)
			req := httptest.NewRequest(http.MethodPatch, "/events/"+eventID.String(), bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			assert.Equal(t, tc.status, w.Code)
			assert.Equal(t, tc.status == http.StatusOK, updated)
		})
	}
}
