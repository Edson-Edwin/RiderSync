package com.ridersync.rental.service;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.ridersync.rental.domain.PricingUnit;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.dto.TripQuote;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RentalTripSearch {
    public record Page(List<RentalListingDto> data, long total, @JsonProperty("total_pages") long totalPages) {}
    private record Offer(UUID id, double distance, TripQuote quote, long total) {}

    // Keep the cheapest matching public offer per physical motorcycle. The winning listing determines the pickup,
    // policies and reservation ID. A radius or explicit rate filter can legitimately change which offer wins.
    private static final String ELIGIBLE = """
            WITH trip AS (
                SELECT ST_SetSRID(ST_MakePoint(?,?),4326)::geography AS origin,?::double precision AS radius,
                       tstzrange(?,?,'[)') AS period,?::text AS pricing,
                       ?::bigint AS hours,?::bigint AS days,?::bigint AS months,?::numeric AS maximum
            ), offers AS (
                SELECT l.id,l.owner_user_id,rental_schema.fleet_unit_key(l.id,l.motorcycle_id) AS unit_key,
                       l.listing_type,l.location <-> trip.origin AS distance,
                       quote.unit,quote.rate,quote.units,quote.total
                FROM rental_schema.rental_listings l
                LEFT JOIN rental_schema.agencies a ON a.id=l.agency_id
                CROSS JOIN trip
                CROSS JOIN LATERAL (
                    SELECT v.unit,v.rate,v.units,v.rate*v.units AS total FROM (VALUES
                        ('HOURLY',l.hourly_price,trip.hours,1),('DAILY',l.daily_price,trip.days,2),
                        ('MONTHLY',l.monthly_price,trip.months,3)
                    ) AS v(unit,rate,units,priority)
                    WHERE (trip.pricing='ALL' OR v.unit=trip.pricing) AND v.rate>0 AND v.rate*v.units<=trip.maximum
                    ORDER BY total,v.priority LIMIT 1
                ) quote
                WHERE l.status='ACTIVE' AND a.deleted_at IS NULL AND l.location IS NOT NULL
                  AND (trip.radius=0 OR ST_DWithin(l.location,trip.origin,trip.radius))
            ), choices AS (
                SELECT DISTINCT ON (owner_user_id,unit_key) * FROM offers
                ORDER BY owner_user_id,unit_key,total,distance,id
            ), eligible AS MATERIALIZED (
                SELECT c.* FROM choices c CROSS JOIN trip
                WHERE rental_schema.pickup_schedule_problem(c.id,lower(trip.period),upper(trip.period)) IS NULL
                  AND NOT EXISTS(SELECT 1 FROM rental_schema.fleet_conflicts(c.id,trip.period,NULL))
            )
            """;

    private final JdbcTemplate db;
    private final RentalListingService listings;
    private final Clock clock;

    public RentalTripSearch(JdbcTemplate db, RentalListingService listings, Clock clock) {
        this.db = db;
        this.listings = listings;
        this.clock = clock;
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Page find(double lon, double lat, double radius, int page, int limit, String pricing, String sort,
                     Instant start, Instant end) {
        RentalListingService.validateSearch(lon,lat,radius,page,limit,pricing,sort);
        var window = FleetAvailabilityService.Window.of(start,end);
        Instant pickup=window.start().toInstant(), dropoff=window.end().toInstant();
        BookingService.requirePickupLead(pickup,clock);
        String order = switch (sort) {
            case "price_asc" -> "total ASC,distance,id";
            case "price_desc" -> "total DESC,distance,id";
            case "type_agency" -> "(listing_type='AGENCY') DESC,distance,id";
            default -> "distance,id";
        };
        // The count row survives a page beyond the final result. Only this page's entities/photos/agencies are hydrated.
        String sql = ELIGIBLE + """
                SELECT n.total_count,p.id,p.distance,p.unit,p.rate,p.units,p.total
                FROM (SELECT count(*) AS total_count FROM eligible) n
                LEFT JOIN (SELECT *,row_number() OVER (ORDER BY %s) AS position FROM eligible
                           ORDER BY %s LIMIT ? OFFSET ?) p ON true
                ORDER BY p.position
                """.formatted(order,order);
        var offers = db.query(sql,(rs,row)->{
            UUID id = rs.getObject("id",UUID.class);
            TripQuote quote = id==null ? null : new TripQuote("INR",PricingUnit.valueOf(rs.getString("unit")),
                    rs.getBigDecimal("rate"),rs.getLong("units"),rs.getBigDecimal("total"));
            return new Offer(id,rs.getDouble("distance"),quote,rs.getLong("total_count"));
        },lon,lat,radius,window.start(),window.end(),pricing,TripPricing.billableUnits(pickup,dropoff,PricingUnit.HOURLY),
                TripPricing.billableUnits(pickup,dropoff,PricingUnit.DAILY),TripPricing.billableUnits(pickup,dropoff,PricingUnit.MONTHLY),
                ListingPublication.MAX_PRICE,limit,page*limit);
        long total = offers.getFirst().total();
        var details = listings.publicListings(offers.stream().map(Offer::id).filter(java.util.Objects::nonNull).toList());
        var rows = new ArrayList<RentalListingDto>();
        for (var offer : offers) {
            if (offer.id()==null) continue;
            var listing = details.get(offer.id());
            listing.setTripQuote(offer.quote());
            listing.setDistanceMeters(offer.distance());
            rows.add(listing);
        }
        return new Page(List.copyOf(rows),total,(total+limit-1)/limit);
    }
}
