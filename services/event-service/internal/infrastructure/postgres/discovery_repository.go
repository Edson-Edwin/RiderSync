package postgres

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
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
	StartAt    time.Time        `json:"s"`
	Distance   float64          `json:"d"`
	ID         string           `json:"i"`
	Sort       event.SortOption `json:"sort"`
	CreatedAt  time.Time        `json:"created"`
	Popularity int              `json:"count"`
}

// The page and total queries share all visibility, search and spatial predicates.
func discoveryBaseQuery(p event.DiscoveryParams) (string, []interface{}, int, string) {
	// Build the SELECT with optional distance column
	var distanceExpr string
	if p.HasLocation {
		distanceExpr = "ST_Distance(e.location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography)"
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
			e.attendee_count, e.capacity, e.is_paid,e.ticket_price,e.currency,CASE WHEN e.currency='INR' THEN (e.ticket_price*100)::bigint END,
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
	if p.HasLocation {
		args = append(args, p.Longitude, p.Latitude)
		argIdx = 4
	}

	// Geospatial radius filter
	if p.HasLocation && p.RadiusKm > 0 {
		query += fmt.Sprintf(" AND ST_DWithin(e.location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $%d)", argIdx)
		args = append(args, p.RadiusKm*1000)
		argIdx++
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

	return query, args, argIdx, distanceExpr
}

func (r *discoveryRepository) CountNearby(ctx context.Context, p event.DiscoveryParams) (int, error) {
	query, args, _, _ := discoveryBaseQuery(p)
	var total int
	err := r.db.QueryRow(ctx, "SELECT COUNT(*) FROM ("+query+") AS matching_events", args...).Scan(&total)
	return total, err
}

func (r *discoveryRepository) SearchNearby(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
	query, args, argIdx, distanceExpr := discoveryBaseQuery(p)

	// Each cursor uses precisely the same fields and directions as its ORDER BY.
	sort := p.Sort
	if sort == "" {
		sort = event.SortDateAsc
	}
	if !p.HasLocation && (sort == event.SortDistanceAsc || sort == event.SortDistanceDsc) {
		sort = event.SortDateAsc
	}
	if p.Cursor != "" {
		var cd CursorData
		decoded, err := base64.StdEncoding.DecodeString(p.Cursor)
		if err != nil || json.Unmarshal(decoded, &cd) != nil || cd.Sort != sort || cd.StartAt.IsZero() || math.IsNaN(cd.Distance) || math.IsInf(cd.Distance, 0) {
			return nil, event.ErrInvalidCursor
		}
		id, err := uuid.Parse(cd.ID)
		if err != nil {
			return nil, event.ErrInvalidCursor
		}
		t, d, identifier := fmt.Sprintf("$%d", argIdx), fmt.Sprintf("$%d", argIdx+1), fmt.Sprintf("$%d", argIdx+2)
		switch sort {
		case event.SortDateAsc:
			query += fmt.Sprintf(" AND (e.start_at,e.id) > (%s,%s)", t, d)
			args = append(args, cd.StartAt, id)
			argIdx += 2
		case event.SortDateDesc:
			query += fmt.Sprintf(" AND (e.start_at < %s OR (e.start_at = %s AND e.id > %s))", t, t, d)
			args = append(args, cd.StartAt, id)
			argIdx += 2
		case event.SortDistanceAsc:
			query += fmt.Sprintf(" AND (%s,e.start_at,e.id) > (%s,%s,%s)", distanceExpr, t, d, identifier)
			args = append(args, cd.Distance, cd.StartAt, id)
			argIdx += 3
		case event.SortDistanceDsc:
			query += fmt.Sprintf(" AND (%s < %s OR (%s = %s AND (e.start_at,e.id) > (%s,%s)))", distanceExpr, t, distanceExpr, t, d, identifier)
			args = append(args, cd.Distance, cd.StartAt, id)
			argIdx += 3
		case event.SortNewest:
			if cd.CreatedAt.IsZero() {
				return nil, event.ErrInvalidCursor
			}
			query += fmt.Sprintf(" AND (e.created_at < %s OR (e.created_at = %s AND e.id > %s))", t, t, d)
			args = append(args, cd.CreatedAt, id)
			argIdx += 2
		case event.SortPopular:
			query += fmt.Sprintf(" AND (e.attendee_count < %s OR (e.attendee_count = %s AND (e.start_at,e.id) > (%s,%s)))", t, t, d, identifier)
			args = append(args, cd.Popularity, cd.StartAt, id)
			argIdx += 3
		default:
			return nil, event.ErrInvalidCursor
		}
	}
	switch sort {
	case event.SortDateDesc:
		query += " ORDER BY e.start_at DESC,e.id ASC"
	case event.SortDistanceAsc:
		query += " ORDER BY distance_meters ASC,e.start_at ASC,e.id ASC"
	case event.SortDistanceDsc:
		query += " ORDER BY distance_meters DESC,e.start_at ASC,e.id ASC"
	case event.SortNewest:
		query += " ORDER BY e.created_at DESC,e.id ASC"
	case event.SortPopular:
		query += " ORDER BY e.attendee_count DESC,e.start_at ASC,e.id ASC"
	default:
		query += " ORDER BY e.start_at ASC,e.id ASC"
	}

	// Limit (fetch one extra to determine hasMore)
	query += fmt.Sprintf(" LIMIT $%d", argIdx)
	args = append(args, p.Limit+1)
	if p.Page != nil {
		query += fmt.Sprintf(" OFFSET $%d", argIdx+1)
		args = append(args, *p.Page*p.Limit)
	}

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
			&e.AttendeeCount, &e.Capacity, &e.IsPaid, &e.TicketPrice, &e.Currency, &e.TicketPriceMinor,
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

	return events, rows.Err()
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
