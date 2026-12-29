package main

import (
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func addPhoto(r *request) (any, error) {
	var p photo
	if err := r.decode(&p); err != nil {
		return nil, err
	}
	b, err := r.lockBike()
	if err != nil {
		return nil, err
	}
	if p.MediaURL == nil || strings.TrimSpace(*p.MediaURL) == "" {
		return nil, bad("Photo mediaUrl cannot be empty")
	}
	url := strings.TrimSpace(*p.MediaURL)
	data, err := r.one(`INSERT INTO rental_schema.rental_listing_photos AS p(id,listing_id,media_url,display_order)
  VALUES(gen_random_uuid(),$1,$2,coalesce($3::integer,(SELECT count(*)::integer FROM rental_schema.rental_listing_photos)))
  RETURNING `+photoJSON, r.id, url, p.Order)
	if err != nil {
		return nil, err
	}
	if b.image == nil || strings.TrimSpace(*b.image) == "" {
		err = r.exec("UPDATE rental_schema.rental_listings SET primary_image_url=$2,updated_at=now() WHERE id=$1", r.id, url)
	}
	return data, err
}

func deletePhoto(r *request) (any, error) {
	b, err := r.lockBike()
	if err != nil {
		return nil, err
	}
	var id, url string
	err = r.row("SELECT listing_id,media_url FROM rental_schema.rental_listing_photos WHERE id=$1", r.photoID).Scan(&id, &url)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Photo not found")
	}
	if err != nil {
		return nil, err
	}
	if id != r.id {
		return nil, bad("Photo does not belong to this listing")
	}
	if err := r.exec("DELETE FROM rental_schema.rental_listing_photos WHERE id=$1 AND listing_id=$2", r.photoID, r.id); err != nil {
		return nil, err
	}
	if b.image != nil && *b.image == url {
		err = r.exec(`UPDATE rental_schema.rental_listings SET primary_image_url=(SELECT media_url FROM
   rental_schema.rental_listing_photos WHERE listing_id=$1 ORDER BY display_order,id LIMIT 1),updated_at=now() WHERE id=$1`, r.id)
	}
	return nil, err
}
func reorderPhotos(r *request) (any, error) {
	var ids []string
	if err := r.decode(&ids); err != nil {
		return nil, err
	}
	if _, err := r.lockBike(); err != nil {
		return nil, err
	}
	for i, s := range ids {
		id, err := uuid.Parse(s)
		if err != nil {
			return nil, wrongType("photoId")
		}
		ids[i] = id.String()
	}
	// Ignore unknown and foreign photos, as in the original partial reorder.
	return nil, r.exec(`WITH input AS (
  SELECT id::uuid AS id,max(n)-1 AS position FROM unnest($2::text[]) WITH ORDINALITY t(id,n) GROUP BY id
 ), changed AS (
  UPDATE rental_schema.rental_listing_photos p SET display_order=input.position FROM input
   WHERE p.id=input.id AND p.listing_id=$1 RETURNING p.id,p.media_url
 )
 UPDATE rental_schema.rental_listings SET primary_image_url=changed.media_url,updated_at=now()
  FROM changed WHERE rental_listings.id=$1 AND changed.id=($2::text[])[1]::uuid`, r.id, ids)
}
