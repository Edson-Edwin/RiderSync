package postgres

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"time"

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
	StartAt time.Time `json:"s"`
	Distance float64  `json:"d"`
	ID      string    `json:"i"`
}

func (r *discoveryRepository) SearchNearby(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
	query := `
		SELECT 
			e.id, e.title, e.description, e.category_id, e.event_type, 
			e.start_at, e.end_at, e.location_name, e.cover_image_id,
			ST_Distance(e.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) AS distance_meters
		FROM events e
		WHERE e.status = 'PUBLISHED' 
		  AND e.visibility = 'PUBLIC'
		  AND e.start_at >= NOW()
		  AND ST_DWithin(e.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
	`
	args := []interface{}{p.Longitude, p.Latitude, p.RadiusKm * 1000}
	argIdx := 4

	if p.SearchTerm != "" {
		query += fmt.Sprintf(" AND e.title ILIKE $%d", argIdx)
		args = append(args, "%"+p.SearchTerm+"%")
		argIdx++
	}

	if p.Category != "" {
		query += fmt.Sprintf(" AND e.category_id = (SELECT id FROM event_categories WHERE name = $%d LIMIT 1)", argIdx)
		args = append(args, strings.ToUpper(p.Category))
		argIdx++
	}
	
	// Handle Cursor for Keyspace pagination (StartAt ASC, Distance ASC, ID ASC)
	if p.Cursor != "" {
		decoded, err := base64.StdEncoding.DecodeString(p.Cursor)
		if err == nil {
			var cd CursorData
			if err := json.Unmarshal(decoded, &cd); err == nil {
				query += fmt.Sprintf(` 
				  AND (e.start_at > $%d OR 
					  (e.start_at = $%d AND ST_Distance(e.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) > $%d) OR
					  (e.start_at = $%d AND ST_Distance(e.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) = $%d AND e.id > $%d)
				  )`, argIdx, argIdx, argIdx+1, argIdx, argIdx+1, argIdx+2)
				args = append(args, cd.StartAt, cd.Distance, cd.ID)
				argIdx += 3
			}
		}
	}

	query += ` ORDER BY e.start_at ASC, distance_meters ASC, e.id ASC LIMIT $` + fmt.Sprintf("%d", argIdx)
	args = append(args, p.Limit+1) // Fetch one extra to determine 'HasMore'

	rows, err := r.db.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var events []event.DiscoveredEvent
	for rows.Next() {
		var e event.DiscoveredEvent
		err := rows.Scan(&e.ID, &e.Title, &e.Description, &e.CategoryID, &e.EventType, 
			&e.StartAt, &e.EndAt, &e.LocationName, &e.CoverImageID, &e.DistanceMeters)
		if err != nil {
			return nil, err
		}
		events = append(events, e)
	}

	return events, nil
}
