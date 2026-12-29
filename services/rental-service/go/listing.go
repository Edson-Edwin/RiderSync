package main

import (
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const photoJSON = `json_build_object('id',p.id,'listingId',p.listing_id,'mediaUrl',p.media_url,
 'displayOrder',p.display_order,'createdAt',p.created_at)`
const photoList = `(SELECT coalesce(json_agg(` + photoJSON + ` ORDER BY p.display_order,p.id),'[]')
 FROM rental_schema.rental_listing_photos p WHERE p.listing_id=l.id)`

// Public result pages never opt in to private fields, even when the caller
// owns some of the bikes. Only detail and the owner's inventory can do so.
func selectBikes(viewer string) string {
	private := `'pickupAddress',NULL,'pickupInstructions',NULL,'pickupContact',NULL`
	if viewer != "" {
		private = `'pickupAddress',CASE WHEN l.owner_user_id=` + viewer + ` THEN l.pickup_address END,
   'pickupInstructions',CASE WHEN l.owner_user_id=` + viewer + ` THEN l.pickup_instructions END,
   'pickupContact',CASE WHEN l.owner_user_id=` + viewer + ` THEN l.pickup_contact END`
	}
	query := `SELECT jsonb_build_object('id',l.id,'motorcycleId',l.motorcycle_id,'ownerUserId',l.owner_user_id,
  'agencyId',l.agency_id,'agencyName',a.name,'listingType',l.listing_type,'status',l.status,
  'latitude',ST_Y(l.location::geometry),'longitude',ST_X(l.location::geometry),
  'hourlyPrice',l.hourly_price,'dailyPrice',l.daily_price,'monthlyPrice',l.monthly_price,
  'hasRentalPermission',l.has_rental_permission,'hasRc',coalesce(l.has_rc,false),
  'hasPermit',coalesce(l.has_permit,false),'hasInsurance',coalesce(l.has_insurance,false),
  'hasPuc',coalesce(l.has_puc,false),'make',l.make,'model',l.model,'year',l.year,
  'displacementCc',l.displacement_cc,'bikeTitle',coalesce(l.bike_title,'Motorcycle Listing'),
  'primaryImageUrl',l.primary_image_url,'description',l.description,'rentalTerms',l.rental_terms,
  'photos',` + photoList + `,'distanceMeters',NULL,` + private + `)`
	if viewer != "" {
		query += ` || CASE WHEN l.owner_user_id=` + viewer + ` THEN jsonb_build_object('documentReviewRequired',l.document_review_required)
   ELSE '{}'::jsonb END`
	}
	return query + listingFrom
}

const listingFrom = ` FROM rental_schema.rental_listings l JOIN rental_schema.agencies a ON a.id=l.agency_id
 WHERE a.deleted_at IS NULL `
const visible = `AND l.id=$1 AND (l.status='ACTIVE' OR l.owner_user_id=$2)`

func readable(r *request, query string) (any, error) {
	var viewer *string
	if r.user != "" {
		viewer = &r.user
	}
	data, err := r.one(query+visible, r.id, viewer)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail(404, "Listing not found")
	}
	return data, err
}
func listing(r *request) (any, error) { return readable(r, selectBikes("$2")) }
func photos(r *request) (any, error)  { return readable(r, "SELECT "+photoList+listingFrom) }
func myListings(r *request) (any, error) {
	return r.many(selectBikes("$1")+"AND l.owner_user_id=$1", r.user)
}

func (r *request) listPage(def int, filter, order string, args pgx.NamedArgs) (any, error) {
	page, e1 := strconv.Atoi(r.param("page", "0"))
	limit, e2 := strconv.Atoi(r.param("limit", strconv.Itoa(def)))
	paginate, e3 := strconv.ParseBool(r.param("paginate", "false"))
	if e1 != nil || e2 != nil || e3 != nil || page < 0 || page > 100000 || limit < 1 || limit > 100 {
		return nil, bad("Invalid pagination")
	}
	args["limit"] = limit
	args["offset"] = page * limit
	filter = " AND l.status='ACTIVE' AND " + filter
	data, err := r.many(selectBikes("")+filter+" ORDER BY "+order+" LIMIT @limit OFFSET @offset", args)
	if err != nil || !paginate {
		return data, err
	}
	var total int64
	if err := r.row("SELECT count(*)"+listingFrom+filter, args).Scan(&total); err != nil {
		return nil, err
	}
	return map[string]any{"data": data, "total": total, "total_pages": (total + int64(limit) - 1) / int64(limit)}, nil
}
func agencyBikes(r *request) (any, error) {
	var exists bool
	err := r.row("SELECT EXISTS(SELECT 1 FROM rental_schema.agencies WHERE id=$1 AND deleted_at IS NULL)", r.id).Scan(&exists)
	if err != nil {
		return nil, err
	}
	if !exists {
		return nil, fail(404, "Agency not found")
	}
	return r.listPage(24, "l.agency_id=@agency", "l.created_at DESC,l.id DESC", pgx.NamedArgs{"agency": r.id})
}
func nearbyBikes(r *request) (any, error) {
	lat, lon, radius, err := r.point("0")
	price := r.param("pricing", "ALL")
	sort := r.param("sort", "distance")
	if err != nil || radius > 500000 || !slices.Contains([]string{"ALL", "HOURLY", "DAILY", "MONTHLY"}, price) ||
		!slices.Contains([]string{"distance", "price_asc", "price_desc", "type_agency"}, sort) {
		return nil, bad("Invalid location, pagination or filters")
	}
	const location = "ST_SetSRID(ST_MakePoint(@lon,@lat),4326)::geography"
	filter := "l.location IS NOT NULL"
	if radius > 0 {
		filter += " AND ST_DWithin(l.location," + location + ",@radius)"
	}
	if price != "ALL" {
		filter += " AND l." + strings.ToLower(price) + "_price IS NOT NULL"
	}
	order := "l.location <-> " + location + ",l.id"
	switch sort {
	case "type_agency":
		order = "CASE WHEN l.listing_type='AGENCY' THEN 0 ELSE 1 END," + order
	case "price_desc":
		order = "coalesce(l.daily_price,l.hourly_price,l.monthly_price) DESC NULLS LAST," + order
	case "price_asc":
		order = "coalesce(l.daily_price,l.hourly_price,l.monthly_price) ASC NULLS LAST," + order
	}
	return r.listPage(50, filter, order, pgx.NamedArgs{"lon": lon, "lat": lat, "radius": radius})
}

func (r *request) lockBike() (*bike, error) {
	b := new(bike)
	var owner bool
	err := r.row(`SELECT owner_user_id=$2,status,bike_title,make,model,primary_image_url,description,year,displacement_cc,
  ST_Y(location::geometry),ST_X(location::geometry),hourly_price::text,daily_price::text,monthly_price::text,
  pickup_address,pickup_contact,pickup_instructions,rental_terms,has_rental_permission,coalesce(has_rc,false),
  coalesce(has_permit,false),coalesce(has_insurance,false),coalesce(has_puc,false),document_review_required
  FROM rental_schema.rental_listings WHERE id=$1 FOR UPDATE`, r.id, r.user).Scan(
		&owner, &b.status, &b.title, &b.makeName, &b.model, &b.image, &b.description, &b.year, &b.cc,
		&b.latitude, &b.longitude, &b.hourly, &b.daily, &b.monthly, &b.address, &b.contact, &b.instructions, &b.terms,
		&b.permission, &b.rc, &b.permit, &b.insurance, &b.puc, &b.reviewRequired)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Listing not found")
	}
	if err != nil {
		return nil, err
	}
	if !owner {
		return nil, denied
	}
	return b, nil
}

func (b *bike) params(r *request) pgx.NamedArgs {
	return pgx.NamedArgs{
		"id": r.id, "motorcycle": b.motorcycle, "owner": r.user, "agency": b.agency,
		"status": b.status, "title": b.title, "make": b.makeName, "model": b.model, "image": b.image,
		"description": b.description, "year": b.year, "cc": b.cc, "lon": b.longitude, "lat": b.latitude,
		"hourly": b.hourly, "daily": b.daily, "monthly": b.monthly, "address": b.address, "contact": b.contact,
		"instructions": b.instructions, "terms": b.terms, "permission": b.permission, "rc": b.rc,
		"permit": b.permit, "insurance": b.insurance, "puc": b.puc, "review": b.reviewRequired,
	}
}

func (r *request) listingEvent(name string) error {
	return r.event("listing", r.id, name, map[string]string{"listingId": r.id, "ownerUserId": r.user})
}

func createListing(r *request) (any, error) {
	var p patch
	if err := r.decode(&p); err != nil {
		return nil, err
	}
	var b bike
	if err := b.apply(p, true); err != nil {
		return nil, err
	}
	var owner bool
	err := r.row("SELECT owner_user_id=$2 FROM rental_schema.agencies WHERE id=$1 AND deleted_at IS NULL FOR KEY SHARE", b.agency, r.user).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, invalid("agencyId", "Choose an existing rental agency.")
	}
	if err != nil {
		return nil, err
	}
	if !owner {
		return nil, denied
	}
	r.id = uuid.NewString()
	if len(b.photos) > 0 && b.image == nil {
		b.image = b.photos[0].MediaURL
	}
	err = r.exec(`INSERT INTO rental_schema.rental_listings
  (id,motorcycle_id,owner_user_id,agency_id,listing_type,status,bike_title,make,model,primary_image_url,
   description,year,displacement_cc,location,hourly_price,daily_price,monthly_price,pickup_address,
   pickup_contact,pickup_instructions,rental_terms,has_rental_permission,has_rc,has_permit,has_insurance,has_puc)
  VALUES(@id,@motorcycle,@owner,@agency,'AGENCY',@status,@title,@make,@model,@image,
   @description,@year,@cc,ST_SetSRID(ST_MakePoint(@lon,@lat),4326)::geography,
   @hourly::text::numeric,@daily::text::numeric,@monthly::text::numeric,@address,
   @contact,@instructions,@terms,@permission,@rc,@permit,@insurance,@puc)`, b.params(r))
	if err != nil {
		return nil, err
	}
	for i, p := range b.photos {
		order := int32(i)
		if p.Order != nil {
			order = *p.Order
		}
		if err := r.exec(`INSERT INTO rental_schema.rental_listing_photos(id,listing_id,media_url,display_order)
   VALUES(gen_random_uuid(),$1,$2,$3)`, r.id, p.MediaURL, order); err != nil {
			return nil, err
		}
	}
	if err := r.listingEvent("LISTING_CREATED"); err != nil {
		return nil, err
	}
	return listing(r)
}

func updateListing(r *request) (any, error) {
	var p patch
	if err := r.decode(&p); err != nil {
		return nil, err
	}
	b, err := r.lockBike()
	if err != nil {
		return nil, err
	}
	if err := b.apply(p, false); err != nil {
		return nil, err
	}
	err = r.exec(`UPDATE rental_schema.rental_listings SET
   status=@status,bike_title=@title,make=@make,model=@model,primary_image_url=@image,
   description=@description,year=@year,displacement_cc=@cc,location=ST_SetSRID(ST_MakePoint(@lon,@lat),4326)::geography,
   hourly_price=@hourly::text::numeric,daily_price=@daily::text::numeric,monthly_price=@monthly::text::numeric,
   pickup_address=@address,pickup_contact=@contact,pickup_instructions=@instructions,rental_terms=@terms,
   has_rental_permission=@permission,has_rc=@rc,has_permit=@permit,has_insurance=@insurance,has_puc=@puc,
   document_review_required=@review,updated_at=now() WHERE id=@id AND owner_user_id=@owner`, b.params(r))
	if err != nil {
		return nil, err
	}
	if err := r.listingEvent("LISTING_UPDATED"); err != nil {
		return nil, err
	}
	return listing(r)
}

func listingStatus(r *request) (any, error) {
	status := r.query.Get("status")
	if status != "ACTIVE" && status != "INACTIVE" {
		return nil, wrongType("status")
	}
	b, err := r.lockBike()
	if err != nil {
		return nil, err
	}
	b.status = status
	if status == "ACTIVE" {
		if err := b.validate(); err != nil {
			return nil, err
		}
	}
	if err := r.exec("UPDATE rental_schema.rental_listings SET status=$1,make=$2,model=$3,updated_at=now() WHERE id=$4", status, b.makeName, b.model, r.id); err != nil {
		return nil, err
	}
	return nil, r.event("listing", r.id, "LISTING_STATUS_CHANGED", map[string]string{"listingId": r.id, "status": status})
}
func deleteListing(r *request) (any, error) {
	if _, err := r.lockBike(); err != nil {
		return nil, err
	}
	if err := r.exec("DELETE FROM rental_schema.rental_listings WHERE id=$1", r.id); err != nil {
		return nil, err
	}
	return nil, r.listingEvent("LISTING_DELETED")
}
