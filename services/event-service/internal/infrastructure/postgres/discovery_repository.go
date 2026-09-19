package postgres

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/event"
)

type discoveryRepository struct {
	db *pgxpool.Pool
}

func NewDiscoveryRepository(db *pgxpool.Pool) event.DiscoveryRepository {
	return &discoveryRepository{db: db}
}

type CursorData struct {
	StartAt  time.Time `json:"s"`
	Distance float64   `json:"d"`
	ID       string    `json:"i"`
}

func (r *discoveryRepository) SearchNearby(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
	// Build the SELECT with optional distance column
	var distanceExpr string
	if p.HasLocation {
		distanceExpr = fmt.Sprintf(
			"ST_Distance(e.location, ST_SetSRID(ST_MakePoint(%f, %f), 4326)::geography)",
			p.Longitude, p.Latitude,
		)
	} else {
		distanceExpr = "0"
	}

	query := fmt.Sprintf(`
		SELECT 
			e.id, e.title, e.description, e.category_id, e.event_type,
			e.start_at, e.end_at,
			e.location_name, e.city, e.state, e.country, e.address,
			ST_X(e.location::geometry) AS longitude,
			ST_Y(e.location::geometry) AS latitude,
			e.cover_image_url, e.cover_image_id,
			e.attendee_count, e.capacity,
			%s AS distance_meters,
			e.creator_id, e.created_at,
			COALESCE(ea.status = 'GOING', false) AS is_joined,
			COALESCE(eb.event_id IS NOT NULL, false) AS is_bookmarked
		FROM events e
		LEFT JOIN event_attendees ea ON ea.event_id = e.id AND ea.user_id = $1
		LEFT JOIN event_bookmarks eb ON eb.event_id = e.id AND eb.user_id = $1
		WHERE e.status = 'PUBLISHED'
		  AND e.visibility = 'PUBLIC'
		  AND e.start_at >= NOW()
	`, distanceExpr)

	userID := p.UserID
	if userID == uuid.Nil {
		userID = uuid.MustParse("00000000-0000-0000-0000-000000000000")
	}

	args := []interface{}{userID}
	argIdx := 2

	// Geospatial radius filter
	if p.HasLocation && p.RadiusKm > 0 {
		query += fmt.Sprintf(" AND ST_DWithin(e.location, ST_SetSRID(ST_MakePoint(%f, %f), 4326)::geography, %d)",
			p.Longitude, p.Latitude, p.RadiusKm*1000)
	}

	// Search term filter (title + description + city + address)
	if p.SearchTerm != "" {
		query += fmt.Sprintf(" AND (e.title ILIKE $%d OR e.description ILIKE $%d OR e.city ILIKE $%d OR e.address ILIKE $%d)",
			argIdx, argIdx, argIdx, argIdx)
		args = append(args, "%"+p.SearchTerm+"%")
		argIdx++
	}

	// Category filter
	if p.Category != "" {
		query += fmt.Sprintf(" AND e.event_type = $%d", argIdx)
		args = append(args, strings.ToUpper(p.Category))
		argIdx++
	}

	// Date range filter
	if p.StartDate != nil {
		query += fmt.Sprintf(" AND e.start_at >= $%d", argIdx)
		args = append(args, *p.StartDate)
		argIdx++
	}
	if p.EndDate != nil {
		query += fmt.Sprintf(" AND e.start_at <= $%d", argIdx)
		args = append(args, *p.EndDate)
		argIdx++
	}

	// Cursor-based pagination
	if p.Cursor != "" {
		decoded, err := base64.StdEncoding.DecodeString(p.Cursor)
		if err == nil {
			var cd CursorData
			if json.Unmarshal(decoded, &cd) == nil {
				query += fmt.Sprintf(`
				  AND (e.start_at > $%d OR
				       (e.start_at = $%d AND e.id::text > $%d)
				  )`, argIdx, argIdx, argIdx+1)
				args = append(args, cd.StartAt, cd.ID)
				argIdx += 2
			}
		}
	}

	// Sorting
	switch p.Sort {
	case event.SortDateDesc:
		query += " ORDER BY e.start_at DESC, distance_meters ASC, e.id ASC"
	case event.SortDistanceAsc:
		if p.HasLocation {
			query += " ORDER BY distance_meters ASC, e.start_at ASC, e.id ASC"
		} else {
			query += " ORDER BY e.start_at ASC, e.id ASC"
		}
	case event.SortDistanceDsc:
		if p.HasLocation {
			query += " ORDER BY distance_meters DESC, e.start_at ASC, e.id ASC"
		} else {
			query += " ORDER BY e.start_at ASC, e.id ASC"
		}
	case event.SortNewest:
		query += " ORDER BY e.created_at DESC, e.id ASC"
	case event.SortPopular:
		query += " ORDER BY e.attendee_count DESC, e.start_at ASC, e.id ASC"
	default: // date_asc (default)
		query += " ORDER BY e.start_at ASC, distance_meters ASC, e.id ASC"
	}

	// Limit (fetch one extra to determine hasMore)
	query += fmt.Sprintf(" LIMIT $%d", argIdx)
	args = append(args, p.Limit+1)

	rows, err := r.db.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("discovery query failed: %w", err)
	}
	defer rows.Close()

	var events []event.DiscoveredEvent
	for rows.Next() {
		var e event.DiscoveredEvent
		var coverImageURL *string
		err := rows.Scan(
			&e.ID, &e.Title, &e.Description, &e.CategoryID, &e.EventType,
			&e.StartAt, &e.EndAt,
			&e.LocationName, &e.City, &e.State, &e.Country, &e.Address,
			&e.Longitude, &e.Latitude,
			&coverImageURL, &e.CoverImageID,
			&e.AttendeeCount, &e.Capacity,
			&e.DistanceMeters,
			&e.CreatorID, &e.CreatedAt,
			&e.IsJoined, &e.IsBookmarked,
		)
		if err != nil {
			return nil, fmt.Errorf("scan failed: %w", err)
		}
		e.CoverImageURL = coverImageURL
		e.DistanceKm = e.DistanceMeters / 1000.0
		events = append(events, e)
	}

	return events, nil
}

func (r *discoveryRepository) GetStats(ctx context.Context, lat, lon float64, radiusKm int) (event.StatsResult, error) {
	now := time.Now()
	firstOfMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	lastOfMonth := firstOfMonth.AddDate(0, 1, 0)

	var nearbyCount, monthCount int

	// Events nearby
	err := r.db.QueryRow(ctx, `
		SELECT COUNT(*) FROM events 
		WHERE status = 'PUBLISHED' AND visibility = 'PUBLIC' AND start_at >= NOW()
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
	`, lon, lat, radiusKm*1000).Scan(&nearbyCount)
	if err != nil {
		nearbyCount = 0
	}

	// Events this month (within radius)
	err = r.db.QueryRow(ctx, `
		SELECT COUNT(*) FROM events 
		WHERE status = 'PUBLISHED' AND visibility = 'PUBLIC'
		  AND start_at >= $1 AND start_at < $2
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5)
	`, firstOfMonth, lastOfMonth, lon, lat, radiusKm*1000).Scan(&monthCount)
	if err != nil {
		monthCount = 0
	}

	return event.StatsResult{
		EventsNearby:    nearbyCount,
		SearchRadiusKm:  radiusKm,
		EventsThisMonth: monthCount,
	}, nil
}

func (r *discoveryRepository) GetPopularLocations(ctx context.Context, lat, lon float64, radiusKm int, limit int) ([]event.PopularLocation, error) {
	query := `
		SELECT 
			city,
			COUNT(*) AS event_count,
			MIN(ST_Distance(location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography)) AS distance_meters,
			MIN(cover_image_url) AS cover_image_url
		FROM events
		WHERE status = 'PUBLISHED' AND visibility = 'PUBLIC'
		  AND start_at >= NOW()
		  AND city IS NOT NULL AND city != ''
		  AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
		GROUP BY city
		ORDER BY event_count DESC, distance_meters ASC
		LIMIT $4
	`

	rows, err := r.db.Query(ctx, query, lon, lat, radiusKm*1000, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var locations []event.PopularLocation
	for rows.Next() {
		var loc event.PopularLocation
		var coverURL *string
		if err := rows.Scan(&loc.City, &loc.EventCount, &loc.DistanceMeters, &coverURL); err != nil {
			continue
		}
		loc.DistanceKm = loc.DistanceMeters / 1000.0
		if coverURL != nil {
			loc.CoverImageURL = *coverURL
		}
		locations = append(locations, loc)
	}
	return locations, nil
}
