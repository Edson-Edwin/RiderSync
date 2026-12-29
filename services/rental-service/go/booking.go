package main

import (
	"errors"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var bookingStates = []string{"PENDING", "CONFIRMED", "ACTIVE", "COMPLETED", "CANCELLED", "EXPIRED"}

// The V14 triggers take the pickup snapshot at INSERT and append history on
// status changes. Never substitute a listing's current private pickup details.
const bookingFields = `'id',b.id,'listingId',b.listing_id,'renterUserId',b.renter_user_id,
 'startTime',lower(b.rental_period),'endTime',upper(b.rental_period),
 'status',b.status,'paymentStatus',b.payment_status,'pricingUnit',b.pricing_unit,
 'unitPrice',b.unit_price,'totalAmount',b.total_amount,
 'bikeTitle',b.bike_title,'agencyName',b.agency_name,'pickupAddress',b.pickup_address,
 'pickupInstructions',b.pickup_instructions,'pickupContact',b.pickup_contact,
 'rentalTerms',b.rental_terms,'historicalDetailsAvailable',b.historical_details_available,
 'renterName',b.renter_name,'canCancel',b.status IN ('PENDING','CONFIRMED')`

const bookingSelect = `SELECT json_build_object(` + bookingFields + `) FROM rental_schema.bookings b `

func myBookings(r *request) (any, error) {
	return r.many(bookingSelect+"WHERE b.renter_user_id=$1", r.user)
}
func booking(r *request) (any, error) {
	data, err := r.one(`SELECT json_build_object(`+bookingFields+`,'statusHistory',
  (SELECT coalesce(json_agg(json_build_object('status',h.status,'changedAt',h.changed_at)
   ORDER BY h.id),'[]') FROM rental_schema.booking_status_history h WHERE h.booking_id=b.id))
  FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON b.listing_id=l.id
  WHERE b.id=$1 AND (b.renter_user_id=$2 OR l.owner_user_id=$2)`, r.id, r.user)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail(404, "Booking not found.")
	}
	return data, err
}

type reservation struct {
	ListingID *string `json:"listingId"`
	Unit      *string `json:"pricingUnit"`
	Start     *string `json:"startTime"`
	End       *string `json:"endTime"`
	Name      *string `json:"renterName"`
}

func parseInstant(value string) (time.Time, error) {
	// Java ZonedDateTime accepts an optional zone following the offset.
	if prefix, zone, ok := strings.Cut(value, "["); ok && strings.HasSuffix(zone, "]") {
		if _, err := time.LoadLocation(strings.TrimSuffix(zone, "]")); err != nil {
			return time.Time{}, err
		}
		value = prefix
	}
	t, err := time.Parse(time.RFC3339Nano, value)
	return t.UTC().Truncate(time.Microsecond), err
}

func (b *reservation) validate() (time.Time, time.Time, error) {
	var start, end time.Time
	if b.ListingID == nil || b.Unit == nil {
		return start, end, bad("Listing and pricing unit are required")
	}
	id, err := uuid.Parse(*b.ListingID)
	if err != nil {
		return start, end, wrongType("listingId")
	}
	*b.ListingID = id.String()
	if !slices.Contains([]string{"HOURLY", "DAILY", "MONTHLY"}, *b.Unit) {
		return start, end, wrongType("pricingUnit")
	}
	if b.Start == nil {
		return start, end, invalid("startTime", "Choose a pickup time.")
	}
	if b.End == nil {
		return start, end, invalid("endTime", "Choose a return time after pickup.")
	}
	start, err = parseInstant(*b.Start)
	if err != nil {
		return start, end, wrongType("startTime")
	}
	end, err = parseInstant(*b.End)
	if err != nil {
		return start, end, wrongType("endTime")
	}
	if b.Name != nil {
		name := strings.TrimSpace(*b.Name)
		if utf8.RuneCountInString(name) > 120 || strings.IndexFunc(name, unicode.IsControl) >= 0 {
			return start, end, invalid("renterName", "Use a pickup name of at most 120 characters without control characters.")
		}
		if name == "" {
			b.Name = nil
		} else {
			b.Name = &name
		}
	}
	return start, end, nil
}

func billingUnits(start, end time.Time, unit string) int64 {
	// Use exact microsecond arithmetic even for intervals beyond time.Duration.
	micros := end.UnixMicro() - start.UnixMicro()
	per := int64(time.Hour / time.Microsecond)
	switch unit {
	case "DAILY":
		per *= 24
	case "MONTHLY":
		per *= 24 * 30
	}
	return 1 + (micros-1)/per
}

func createBooking(r *request) (any, error) {
	var b reservation
	if err := r.decode(&b); err != nil {
		return nil, err
	}
	start, end, err := b.validate()
	if err != nil {
		return nil, err
	}
	var key *string
	if len(r.header.Values("Idempotency-Key")) > 0 {
		value := r.header.Get("Idempotency-Key")
		if strings.TrimSpace(value) == "" || utf8.RuneCountInString(value) > 255 {
			return nil, invalid("idempotencyKey", "Provide a nonblank booking retry key of at most 255 characters.")
		}
		key = &value
		// Keep the same key namespace and lock order as Java during rollouts.
		if err := r.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "rental-booking:"+r.user+":"+value); err != nil {
			return nil, err
		}
		var id string
		var matches bool
		err := r.row(`SELECT id,listing_id=$3 AND pricing_unit=$4
   AND lower(rental_period)=$5 AND upper(rental_period)=$6
   AND renter_name IS NOT DISTINCT FROM $7
   FROM rental_schema.bookings WHERE renter_user_id=$1 AND idempotency_key=$2`,
			r.user, key, b.ListingID, b.Unit, start, end, b.Name).Scan(&id, &matches)
		if err == nil {
			if !matches {
				return nil, &problem{409, "This retry key was used for different booking details. Check My Rentals before making a new request.", "idempotencyKey"}
			}
			return r.one(bookingSelect+"WHERE b.id=$1", id)
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}

	if !end.After(start) {
		return nil, invalid("endTime", "Choose a return time after pickup.")
	}
	var active, supported bool
	err = r.row(`SELECT status='ACTIVE', coalesce(CASE $2::text
  WHEN 'HOURLY' THEN hourly_price WHEN 'DAILY' THEN daily_price ELSE monthly_price END,0)>0
  FROM rental_schema.rental_listings WHERE id=$1 FOR UPDATE`, b.ListingID, b.Unit).Scan(&active, &supported)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Listing not found")
	}
	if err != nil {
		return nil, err
	}
	if start.Before(time.Now().Add(15 * time.Minute)) {
		return nil, invalid("startTime", "Choose a pickup time at least 15 minutes from now.")
	}
	if !active {
		return nil, bad("Listing is not active")
	}
	if !supported {
		return nil, bad("Pricing unit not supported for this listing")
	}
	id := uuid.NewString()
	// The exclusion constraint arbitrates overlapping [pickup, return) ranges.
	// Keep prices numeric throughout and initialize payment independently.
	err = r.exec(`INSERT INTO rental_schema.bookings
  (id,listing_id,renter_user_id,renter_name,rental_period,status,payment_status,pricing_unit,unit_price,total_amount,idempotency_key)
  SELECT $1,$2,$3,$4,tstzrange($5,$6,'[)'),'PENDING','UNPAID',$7::text,rate,rate*$8::bigint,$9
  FROM (SELECT CASE $7::text WHEN 'HOURLY' THEN hourly_price WHEN 'DAILY' THEN daily_price
    ELSE monthly_price END AS rate FROM rental_schema.rental_listings WHERE id=$2) AS price`,
		id, b.ListingID, r.user, b.Name, start, end, b.Unit, billingUnits(start, end, *b.Unit), key)
	if err != nil {
		return nil, err
	}
	if err := r.event("booking", id, "BOOKING_CREATED", map[string]string{"bookingId": id, "listingId": *b.ListingID, "renterUserId": r.user}); err != nil {
		return nil, err
	}
	return r.one(bookingSelect+"WHERE b.id=$1", id)
}

var transitionConflict = fail(409, "Booking changed. Refresh its current status before trying again.")

func checkTransition(current, next string, isOwner, isRenter bool) error {
	if !isOwner && !(isRenter && next == "CANCELLED") {
		return denied
	}
	var valid bool
	switch next {
	case "CONFIRMED", "EXPIRED":
		valid = current == "PENDING"
	case "ACTIVE":
		valid = current == "CONFIRMED"
	case "COMPLETED":
		valid = current == "ACTIVE"
	case "CANCELLED":
		valid = current == "PENDING" || current == "CONFIRMED"
	default:
		return bad("Unknown status: " + next)
	}
	if !valid {
		return transitionConflict
	}
	return nil
}

func bookingStatus(r *request) (any, error) {
	next := r.query.Get("status")
	if !slices.Contains(bookingStates, next) {
		return nil, wrongType("status")
	}
	var current string
	var owner, renter bool
	err := r.row(`SELECT b.status,l.owner_user_id=$2,b.renter_user_id=$2 FROM rental_schema.bookings b
  JOIN rental_schema.rental_listings l ON l.id=b.listing_id WHERE b.id=$1`, r.id, r.user).Scan(&current, &owner, &renter)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, bad("Booking not found")
	}
	if err != nil {
		return nil, err
	}
	if err := checkTransition(current, next, owner, renter); err != nil {
		return nil, err
	}
	if next == "CONFIRMED" {
		var pickup time.Time
		err := r.row("SELECT lower(rental_period) FROM rental_schema.bookings WHERE id=$1 FOR UPDATE", r.id).Scan(&pickup)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, transitionConflict
		}
		if err != nil {
			return nil, err
		}
		if !pickup.After(time.Now()) {
			return nil, &problem{409, "Pickup time has passed. Ask the renter to choose a new pickup time.", "startTime"}
		}
	}
	tag, err := r.db.Exec(r.ctx, "UPDATE rental_schema.bookings SET status=$1,updated_at=now() WHERE id=$2 AND status=$3", next, r.id, current)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, transitionConflict
	}
	return nil, r.event("booking", r.id, "BOOKING_STATUS_CHANGED", map[string]string{"bookingId": r.id, "newStatus": next})
}
