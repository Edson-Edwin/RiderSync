package main

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"
)

const agencyJSON = `json_build_object('id',id,'ownerUserId',owner_user_id,'name',name,
 'verificationStatus',CASE WHEN license_validity<current_date THEN 'EXPIRED' ELSE verification_status END,
 'contactInfo',contact_info,'latitude',ST_Y(location::geometry),'longitude',ST_X(location::geometry),
 'licenseNumber',license_number,'licenseValidity',license_validity,'licensingAuthority',licensing_authority,
 'address',address)`
const selectAgency = `SELECT ` + agencyJSON + ` FROM rental_schema.agencies WHERE deleted_at IS NULL `

func agency(r *request) (any, error) {
	data, err := r.one(selectAgency+"AND id=$1", r.id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Agency not found")
	}
	return data, err
}
func myAgency(r *request) (any, error) {
	data, err := r.one(selectAgency+"AND owner_user_id=$1", r.user)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail(404, "")
	}
	return data, err
}
func (r *request) param(name, def string) string {
	if value := r.query.Get(name); value != "" {
		return value
	}
	return def
}
func (r *request) point(def string) (float64, float64, float64, error) {
	lat, e1 := strconv.ParseFloat(r.query.Get("lat"), 64)
	lon, e2 := strconv.ParseFloat(r.query.Get("lon"), 64)
	radius, e3 := strconv.ParseFloat(r.param("radius", def), 64)
	if e1 != nil || e2 != nil || e3 != nil || !(math.Abs(lat) <= 90 && math.Abs(lon) <= 180 && radius >= 0 && radius <= math.MaxFloat64) {
		return 0, 0, 0, bad("Invalid location, pagination or filters")
	}
	return lat, lon, radius, nil
}
func nearbyAgencies(r *request) (any, error) {
	lat, lon, radius, err := r.point("10000")
	if err != nil {
		return nil, err
	}
	return r.many(selectAgency+`AND location IS NOT NULL AND ST_DWithin(location,
  ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,$3)`, lon, lat, radius)
}

type agencyInput struct {
	Name      *string         `json:"name"`
	Contact   *string         `json:"contactInfo"`
	Number    *string         `json:"licenseNumber"`
	Authority *string         `json:"licensingAuthority"`
	Address   *string         `json:"address"`
	Latitude  *float64        `json:"latitude"`
	Longitude *float64        `json:"longitude"`
	Validity  json.RawMessage `json:"licenseValidity"`
	date      *time.Time
}

func javaLength(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

func (a *agencyInput) validate(create bool) error {
	if (create || a.Name != nil) && (a.Name == nil || strings.TrimSpace(*a.Name) == "" || javaLength(*a.Name) > 255) {
		return bad("Agency name is required and must be at most 255 characters")
	}
	if (a.Latitude == nil) != (a.Longitude == nil) || a.Latitude != nil && (math.Abs(*a.Latitude) > 90 || math.Abs(*a.Longitude) > 180) {
		return bad("Valid latitude and longitude must be supplied together")
	}
	for _, v := range []*string{a.Number, a.Authority} {
		if v != nil && javaLength(*v) > 255 {
			return bad("License details must be at most 255 characters")
		}
	}
	for _, v := range []*string{a.Address, a.Contact} {
		if v != nil && javaLength(*v) > 4000 {
			return bad("Agency address and contact details must be at most 4000 characters")
		}
	}
	if a.Validity != nil && string(a.Validity) != "null" {
		var raw string
		if json.Unmarshal(a.Validity, &raw) != nil {
			return wrongType("licenseValidity")
		}
		if raw != "" {
			date, err := time.Parse(time.DateOnly, raw)
			if err != nil {
				return wrongType("licenseValidity")
			}
			a.date = &date
		}
	}
	return nil
}

func createAgency(r *request) (any, error) {
	var a agencyInput
	if err := r.decode(&a); err != nil {
		return nil, err
	}
	if err := a.validate(true); err != nil {
		return nil, err
	}
	// The released schema indexes the owner but does not enforce uniqueness.
	if err := r.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "rental-agency:"+r.user); err != nil {
		return nil, err
	}
	var exists bool
	if err := r.row("SELECT EXISTS(SELECT 1 FROM rental_schema.agencies WHERE owner_user_id=$1)", r.user).Scan(&exists); err != nil {
		return nil, err
	}
	if exists {
		return nil, bad("User already has an agency")
	}
	return r.one(`INSERT INTO rental_schema.agencies
 (id,owner_user_id,name,contact_info,license_number,license_validity,licensing_authority,address,location)
 VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,ST_SetSRID(ST_MakePoint($8,$9),4326)::geography)
 RETURNING `+agencyJSON, r.user, a.Name, a.Contact, a.Number, a.date, a.Authority, a.Address, a.Longitude, a.Latitude)
}

func updateAgency(r *request) (any, error) {
	var a agencyInput
	if err := r.decode(&a); err != nil {
		return nil, err
	}
	if err := a.validate(false); err != nil {
		return nil, err
	}
	data, err := r.one(`UPDATE rental_schema.agencies SET verification_status='PENDING',updated_at=now(),
 name=coalesce($2,name),contact_info=coalesce($3,contact_info),license_number=coalesce($4,license_number),
 license_validity=CASE WHEN $10 THEN $5 ELSE license_validity END,licensing_authority=coalesce($6,licensing_authority),
 address=coalesce($7,address),location=coalesce(ST_SetSRID(ST_MakePoint($8,$9),4326)::geography,location)
 WHERE owner_user_id=$1 AND deleted_at IS NULL RETURNING `+agencyJSON, r.user, a.Name, a.Contact, a.Number, a.date, a.Authority, a.Address, a.Longitude, a.Latitude, a.Validity != nil)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("No agency found for user")
	}
	return data, err
}
func deleteAgency(r *request) (any, error) {
	// A booking FK violation rolls back the entire operation including events.
	if err := r.exec(`WITH removed AS (
   DELETE FROM rental_schema.rental_listings WHERE owner_user_id=$1 RETURNING id,owner_user_id)
  INSERT INTO rental_schema.outbox_events(id,aggregate_type,aggregate_id,event_type,payload)
   SELECT gen_random_uuid(),'listing',id::text,'LISTING_DELETED',
    json_build_object('listingId',id,'ownerUserId',owner_user_id)::text FROM removed`, r.user); err != nil {
		return nil, err
	}
	if err := r.exec("DELETE FROM rental_schema.agencies WHERE owner_user_id=$1 AND deleted_at IS NULL", r.user); err != nil {
		return nil, err
	}
	return nil, r.exec("DELETE FROM rental_schema.rental_owners WHERE user_id=$1", r.user)
}

var reviewStates = []string{"PENDING", "VERIFIED", "REJECTED"}

func reviewQueue(r *request) (any, error) {
	status := r.param("status", "PENDING")
	page, e1 := strconv.Atoi(r.param("page", "0"))
	paginate, e2 := strconv.ParseBool(r.param("paginate", "false"))
	if e1 != nil || e2 != nil || page < 0 || page > 100000 || !slices.Contains(reviewStates, status) {
		return nil, bad("Invalid status or page")
	}
	items, err := r.many(`SELECT row_to_json(a) FROM (SELECT id,owner_user_id,name,license_number,
  license_validity,licensing_authority,address,verification_status,verification_note,verified_at,updated_at
  FROM rental_schema.agencies WHERE verification_status=$1 ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET $2) a`, status, page*25)
	if err != nil || !paginate {
		return items, err
	}
	var pages int64
	err = r.row("SELECT (count(*)+24)/25 FROM rental_schema.agencies WHERE verification_status=$1", status).Scan(&pages)
	return map[string]any{"items": items, "page_count": pages}, err
}
func reviewAudit(r *request) (any, error) {
	return r.many("SELECT row_to_json(a) FROM rental_schema.agency_review_audit a ORDER BY created_at DESC LIMIT 100")
}

func reviewAgency(r *request) (any, error) {
	var body struct {
		Status string `json:"status"`
		Note   string `json:"note"`
	}
	if err := r.decode(&body); err != nil {
		return nil, err
	}
	body.Note = strings.TrimSpace(body.Note)
	if !slices.Contains(reviewStates, body.Status) || body.Note == "" || javaLength(body.Note) > 2000 {
		return nil, bad("Choose a review outcome and record a reason")
	}
	var own, current bool
	var number, authority string
	err := r.row(`SELECT owner_user_id=$2,coalesce(license_number,''),coalesce(licensing_authority,''),
  coalesce(license_validity>=current_date,false) FROM rental_schema.agencies WHERE id=$1 FOR UPDATE`, r.id, r.user).Scan(&own, &number, &authority, &current)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail(404, "")
	}
	if err != nil {
		return nil, err
	}
	if own {
		return nil, fail(403, "An administrator cannot verify their own agency")
	}
	if body.Status == "VERIFIED" && (!current || strings.TrimSpace(number) == "" || strings.TrimSpace(authority) == "") {
		return nil, fail(409, "Current licence details are required for verification")
	}
	err = r.exec(`UPDATE rental_schema.agencies SET verification_status=$2::varchar,verification_note=$3,
  verified_at=CASE WHEN $2::varchar='VERIFIED' THEN now() ELSE NULL END,updated_at=now() WHERE id=$1`, r.id, body.Status, body.Note)
	if err != nil {
		return nil, err
	}
	err = r.exec(`INSERT INTO rental_schema.agency_review_audit(id,agency_id,actor_id,status,note)
  VALUES(gen_random_uuid(),$1,$2,$3,$4)`, r.id, r.user, body.Status, body.Note)
	return map[string]string{"status": body.Status}, err
}
