package postgres

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/stretchr/testify/require"
	"testing"
	"time"
)

func TestPrivateEventPolicyAndDiscoveryPagination(t *testing.T) {
	pool, cleanup := setupTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()
	ctx := context.Background()
	_, err := pool.Exec(ctx, `ALTER TABLE event_attendees ADD COLUMN created_at TIMESTAMPTZ DEFAULT NOW(), ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW(), ADD PRIMARY KEY(event_id,user_id)`)
	require.NoError(t, err)
	events := NewEventRepository(pool)
	attendees := NewAttendeeRepository(pool)
	owner, outsider := uuid.New(), uuid.New()
	create := func(visibility event.Visibility, status event.Status, paid bool, index int) *event.Event {
		e := &event.Event{ID: uuid.New(), CreatorID: owner, Title: "Policy event", Description: "Real policy fixture", EventType: "OTHERS", Visibility: visibility, Status: status,
			StartAt:  time.Now().UTC().Truncate(time.Second).Add(48 * time.Hour).Add(time.Duration(index/2) * time.Hour),
			Location: event.Location{Latitude: 9.9 + float64(index)*.01, Longitude: 76.2}, Version: 1, IsPaid: paid, TicketPrice: 100}
		require.NoError(t, events.Create(ctx, e))
		return e
	}
	private := create(event.VisibilityPrivate, event.StatusPublished, false, 0)
	_, err = events.FindByID(ctx, private.ID, uuid.Nil)
	require.Error(t, err)
	_, err = events.FindByID(ctx, private.ID, outsider)
	require.Error(t, err)
	_, err = events.FindByID(ctx, private.ID, owner)
	require.NoError(t, err)
	_, err = attendees.RSVPTx(ctx, private.ID, outsider)
	require.Error(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO event_attendees(event_id,user_id,status) VALUES($1,$2,'GOING')`, private.ID, outsider)
	require.NoError(t, err)
	_, err = events.FindByID(ctx, private.ID, outsider)
	require.NoError(t, err)
	draft := create(event.VisibilityPublic, event.StatusDraft, false, 1)
	_, err = events.FindByID(ctx, draft.ID, uuid.Nil)
	require.Error(t, err)
	paid := create(event.VisibilityPublic, event.StatusPublished, true, 2)
	_, err = attendees.RSVPTx(ctx, paid.ID, outsider)
	require.Error(t, err)
	cancelled := create(event.VisibilityPublic, event.StatusCancelled, false, 3)
	_, err = attendees.RSVPTx(ctx, cancelled.ID, outsider)
	require.Error(t, err)
	for i := 4; i < 12; i++ {
		e := create(event.VisibilityPublic, event.StatusPublished, false, i)
		_, err = pool.Exec(ctx, `UPDATE events SET created_at=NOW()-($2 * interval '1 hour'),attendee_count=$3 WHERE id=$1`, e.ID, i, i%3)
		require.NoError(t, err)
	}
	repo := NewDiscoveryRepository(pool)
	for _, sort := range []event.SortOption{event.SortDateAsc, event.SortDateDesc, event.SortDistanceAsc, event.SortDistanceDsc, event.SortNewest, event.SortPopular} {
		t.Run(string(sort), func(t *testing.T) {
			params := event.DiscoveryParams{HasLocation: true, Latitude: 9.9, Longitude: 76.2, RadiusKm: 500, Sort: sort, Limit: 100}
			expected, err := repo.SearchNearby(ctx, params)
			require.NoError(t, err)
			var actual []uuid.UUID
			params.Limit = 2
			for page := 0; page < 20; page++ {
				rows, err := repo.SearchNearby(ctx, params)
				require.NoError(t, err)
				more := len(rows) > params.Limit
				if more {
					rows = rows[:params.Limit]
				}
				for _, row := range rows {
					actual = append(actual, row.ID)
				}
				if !more {
					break
				}
				last := rows[len(rows)-1]
				cursor, _ := json.Marshal(CursorData{StartAt: last.StartAt, Distance: last.DistanceMeters, ID: last.ID.String(), Sort: sort, CreatedAt: last.CreatedAt, Popularity: last.AttendeeCount})
				params.Cursor = base64.StdEncoding.EncodeToString(cursor)
			}
			ids := make([]uuid.UUID, 0, len(expected))
			for _, row := range expected {
				ids = append(ids, row.ID)
			}
			require.Equal(t, ids, actual, "every page must match the selected global order without repeats or omissions")
			params.Cursor = ""
			total, err := repo.CountNearby(ctx, params)
			require.NoError(t, err)
			require.Equal(t, len(expected), total, "count must use the same public/future/location filters")
			var numbered []uuid.UUID
			for page := 0; page*params.Limit < total; page++ {
				params.Page = &page
				rows, err := repo.SearchNearby(ctx, params)
				require.NoError(t, err)
				if len(rows) > params.Limit {
					rows = rows[:params.Limit]
				}
				for _, row := range rows {
					numbered = append(numbered, row.ID)
				}
			}
			require.Equal(t, ids, numbered, "numbered pages must preserve every global sort")
			params.SearchTerm = "no matching event"
			total, err = repo.CountNearby(ctx, params)
			require.NoError(t, err)
			require.Zero(t, total)
		})
	}
}
