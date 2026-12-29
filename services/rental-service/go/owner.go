package main

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/google/uuid"
)

func ownerStatus(r *request) (any, error) {
	return r.one(`SELECT json_build_object('userId',$1::uuid,'businessName',o.business_name,
  'phone',o.phone,'email',o.email,'bio',o.bio,
  'status',coalesce(o.status,CASE WHEN agency THEN 'ACTIVE' ELSE 'NONE' END),
  'isVerified',coalesce(o.is_verified,CASE WHEN agency THEN true END),
  'createdAt',o.created_at,'isOwner',agency,'owner',agency)
  FROM (SELECT EXISTS(SELECT 1 FROM rental_schema.agencies WHERE owner_user_id=$1 AND deleted_at IS NULL) AS agency) a
  LEFT JOIN rental_schema.rental_owners o ON o.user_id=$1`, r.user)
}

func onboard(r *request) (any, error) {
	var body struct {
		Business string  `json:"businessName"`
		Phone    *string `json:"phone"`
		Email    *string `json:"email"`
		Bio      *string `json:"bio"`
	}
	if err := r.decode(&body); err != nil {
		return nil, err
	}
	if strings.TrimSpace(body.Business) == "" {
		return nil, bad("Business or display name is required")
	}
	if err := r.exec(`INSERT INTO rental_schema.rental_owners AS o(user_id,business_name,phone,email,bio)
  VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET
  business_name=excluded.business_name,phone=coalesce(excluded.phone,o.phone),
  email=coalesce(excluded.email,o.email),bio=coalesce(excluded.bio,o.bio),
  status='ACTIVE',is_verified=true,updated_at=now()`, r.user, body.Business, body.Phone, body.Email, body.Bio); err != nil {
		return nil, err
	}
	return ownerStatus(r)
}

const ownerFrom = ` FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
 WHERE l.owner_user_id=$1 `
const ownerDetails = `'listingId',b.listing_id,'bikeTitle',b.bike_title,'renterUserId',b.renter_user_id,
 'renterName',b.renter_name,'startTime',lower(b.rental_period),'endTime',upper(b.rental_period),'status',b.status`
const ownerSelect = `SELECT json_build_object('id',b.id,` + ownerDetails + `,
 'primaryImageUrl',l.primary_image_url,'paymentStatus',b.payment_status,'pricingUnit',b.pricing_unit,
 'unitPrice',b.unit_price,'totalAmount',b.total_amount,'createdAt',b.created_at)` + ownerFrom

func calendar(r *request) (any, error) {
	return r.many(`SELECT json_build_object('bookingId',b.id,`+ownerDetails+`)`+ownerFrom+`
  AND b.status NOT IN ('CANCELLED','EXPIRED') ORDER BY b.created_at DESC`, r.user)
}
func ownerBookings(r *request) (any, error) {
	const order = " ORDER BY b.created_at DESC"
	id := r.query.Get("listingId")
	if id != "" && uuid.Validate(id) != nil {
		return nil, wrongType("listingId")
	}
	if status := r.query.Get("status"); status != "" {
		if !slices.Contains(bookingStates, status) {
			return nil, wrongType("status")
		}
		return r.many(ownerSelect+" AND b.status=$2"+order, r.user, status)
	}
	if id != "" {
		return r.many(ownerSelect+" AND b.listing_id=$2"+order, r.user, id)
	}
	return r.many(ownerSelect+order, r.user)
}

type totals struct {
	bikes, listed, missing int64
	bookings               int64
	byStatus               map[string]int64
	booked, outstanding    json.Number
	utilization            float64
}

func (s *totals) financial() map[string]any {
	// There is no ledger of settlements, refunds or payouts.
	return map[string]any{"bookedValue": s.booked, "outstandingAmount": s.outstanding,
		"collectedAmount": nil, "refundedAmount": nil, "payoutAmount": nil}
}
func summary(r *request) (totals, error) {
	s := totals{byStatus: make(map[string]int64)}
	var booked, outstanding string
	err := r.row(`SELECT count(*),count(*) FILTER (WHERE status='ACTIVE'),
  count(*) FILTER (WHERE primary_image_url IS NULL OR primary_image_url ~ '^[[:space:]]*$')
  FROM rental_schema.rental_listings WHERE owner_user_id=$1`, r.user).Scan(&s.bikes, &s.listed, &s.missing)
	if err != nil {
		return s, err
	}
	err = r.row(`SELECT coalesce(sum(n),0)::bigint,coalesce(json_object_agg(status,n),'{}'),
  coalesce(sum(value) FILTER (WHERE status IN ('CONFIRMED','ACTIVE','COMPLETED')),0)::text,
  coalesce(sum(outstanding) FILTER (WHERE status IN ('CONFIRMED','ACTIVE','COMPLETED')),0)::text
  FROM (SELECT b.status,count(*) n,sum(b.total_amount) value,
   sum(b.total_amount) FILTER (WHERE payment_status IN ('UNPAID','PENDING','FAILED')) outstanding`+
		ownerFrom+` GROUP BY b.status) counts`, r.user).Scan(&s.bookings, &s.byStatus, &booked, &outstanding)
	if err != nil {
		return s, err
	}
	s.booked = json.Number(booked)
	s.outstanding = json.Number(outstanding)
	if s.bikes > 0 {
		s.utilization = math.Round(float64(s.byStatus["ACTIVE"])/float64(s.bikes)*1000) / 10
	}
	return s, nil
}
func analytics(r *request) (any, error) {
	s, err := summary(r)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"financialSummary": s.financial(), "totalBookings": s.bookings, "bookingsByStatus": s.byStatus,
		"overallUtilization": s.utilization, "pendingRevenue": s.outstanding,
		"totalRevenue": nil, "paidRevenue": nil, "revenueByMonth": nil,
	}, nil
}

func dashboard(r *request) (any, error) {
	s, err := summary(r)
	if err != nil {
		return nil, err
	}
	overview := map[string]any{
		"totalBikes": s.bikes, "activeListings": s.listed, "pendingBookings": s.byStatus["PENDING"],
		"confirmedBookings": s.byStatus["CONFIRMED"], "activeRentals": s.byStatus["ACTIVE"],
		"completedRentals": s.byStatus["COMPLETED"], "unpaidAmount": s.outstanding,
		"utilizationRate": s.utilization, "totalRevenue": nil,
	}
	upcoming, err := r.many(ownerSelect+" AND b.status IN ('PENDING','CONFIRMED') ORDER BY b.created_at DESC LIMIT 5", r.user)
	if err != nil {
		return nil, err
	}
	active, err := r.many(ownerSelect+" AND b.status='ACTIVE' ORDER BY b.created_at DESC LIMIT 5", r.user)
	if err != nil {
		return nil, err
	}
	performance, err := r.many(`SELECT json_build_object('listingId',l.id,
  'bikeTitle',coalesce(l.bike_title,'Motorcycle '||left(l.id::text,6)),'status',l.status,
  'bookingsCount',count(b.id),'bookedValue',coalesce(sum(b.total_amount),0),'revenue',NULL,'utilization',0)
  FROM rental_schema.rental_listings l LEFT JOIN rental_schema.bookings b ON b.listing_id=l.id
   AND b.status IN ('CONFIRMED','ACTIVE','COMPLETED') WHERE l.owner_user_id=$1 GROUP BY l.id`, r.user)
	if err != nil {
		return nil, err
	}

	alerts := []map[string]string{}
	alert := func(kind, message, url string) {
		alerts = append(alerts, map[string]string{"type": kind, "message": message, "actionUrl": url})
	}
	if n := s.byStatus["PENDING"]; n > 0 {
		alert("URGENT", fmt.Sprintf("You have %d pending booking request(s) awaiting your confirmation.", n), "/rental-owner/bookings?status=PENDING")
	}
	if n := s.bikes - s.listed; n > 0 {
		alert("WARNING", fmt.Sprintf("%d of your bike listings are currently inactive and hidden from riders.", n), "/rental-owner/bikes")
	}
	if s.missing > 0 {
		alert("INFO", fmt.Sprintf("%d bike(s) have no photos uploaded yet. Adding photos increases bookings by 3x.", s.missing), "/rental-owner/bikes")
	}
	return map[string]any{
		"overview": overview, "financialSummary": s.financial(), "upcomingBookings": upcoming,
		"activeRentals": active, "bikePerformance": performance, "alerts": alerts,
	}, nil
}
