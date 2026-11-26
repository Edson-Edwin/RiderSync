package com.ridersync.rental.repository;

import com.ridersync.rental.domain.Booking;
import com.ridersync.rental.domain.BookingStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface BookingRepository extends JpaRepository<Booking, UUID> {
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE rental_schema.bookings SET status=:next, updated_at=now() WHERE id=:id AND status=:expected", nativeQuery = true)
    int transitionStatus(@Param("id") UUID id, @Param("expected") String expected, @Param("next") String next);

    @Query(value = "SELECT lower(rental_period) FROM rental_schema.bookings WHERE id=:id FOR UPDATE", nativeQuery = true)
    Optional<java.time.Instant> lockPickupForConfirmation(@Param("id") UUID id);

    interface OwnerTotals {
        long getTotalBookings(); long getActiveUnits(); long getFleetUnits();
        long getPending(); long getConfirmed(); long getActive();
        long getCompleted(); long getCancelled(); long getExpired();
        BigDecimal getBookedValue(); BigDecimal getOutstandingAmount(); long getUnknownCurrencyBookings();
    }

    @Query(value = """
        SELECT COUNT(*) AS "totalBookings",
          (SELECT COUNT(DISTINCT rental_schema.fleet_unit_key(f.id,f.motorcycle_id)) FROM rental_schema.rental_listings f
             WHERE f.owner_user_id=:owner) AS "fleetUnits",
          COUNT(DISTINCT rental_schema.fleet_unit_key(l.id,l.motorcycle_id)) FILTER (WHERE b.status='ACTIVE') AS "activeUnits",
          COUNT(*) FILTER (WHERE b.status='PENDING') AS pending,
          COUNT(*) FILTER (WHERE b.status='CONFIRMED') AS confirmed,
          COUNT(*) FILTER (WHERE b.status='ACTIVE') AS active,
          COUNT(*) FILTER (WHERE b.status='COMPLETED') AS completed,
          COUNT(*) FILTER (WHERE b.status='CANCELLED') AS cancelled,
          COUNT(*) FILTER (WHERE b.status='EXPIRED') AS expired,
          COUNT(*) FILTER (WHERE b.currency IS NULL AND b.status IN ('CONFIRMED','ACTIVE','COMPLETED')) AS "unknownCurrencyBookings",
          COALESCE(SUM(b.total_amount) FILTER (WHERE b.currency='INR' AND b.status IN ('CONFIRMED','ACTIVE','COMPLETED')),0) AS "bookedValue",
          COALESCE(SUM(b.total_amount) FILTER (WHERE b.currency='INR' AND b.status IN ('CONFIRMED','ACTIVE','COMPLETED')
            AND b.payment_status IN ('UNPAID','PENDING','FAILED')),0) AS "outstandingAmount"
        FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
        WHERE l.owner_user_id=:owner
        """, nativeQuery = true)
    OwnerTotals summarizeOwner(@Param("owner") UUID owner);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "listing")
    List<Booking> findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(UUID ownerUserId, List<BookingStatus> statuses);
    @Query(value="""
        SELECT b.* FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
        WHERE l.owner_user_id=:owner AND b.status IN ('PENDING','CONFIRMED') AND lower(b.rental_period)>=now()
        ORDER BY lower(b.rental_period),b.id LIMIT 5
        """,nativeQuery=true)
    List<Booking> upcomingPickups(@Param("owner") UUID owner);

    String AFTER_BOOKING = """
        AND (:seeking=false OR b.createdAt<:afterTime OR (b.createdAt=:afterTime AND b.id>:afterId)
             OR (b.createdAt IS NULL AND (:hasTime=true OR b.id>:afterId)))
        ORDER BY b.createdAt DESC NULLS LAST,b.id
        """;

    @Query("""
        SELECT b FROM Booking b JOIN FETCH b.listing l WHERE l.ownerUserId=:owner
        AND (:status IS NULL OR b.status=:status) AND (:listing IS NULL OR l.id=:listing)
        """ + AFTER_BOOKING)
    List<Booking> ownerPage(@Param("owner") UUID owner,@Param("status") BookingStatus status,@Param("listing") UUID listing,
            @Param("seeking") boolean seeking,@Param("hasTime") boolean hasTime,@Param("afterTime") java.time.ZonedDateTime afterTime,
            @Param("afterId") UUID afterId,org.springframework.data.domain.Pageable page);

    @Query("""
        SELECT b FROM Booking b JOIN FETCH b.listing l WHERE l.ownerUserId=:owner AND b.status NOT IN ('CANCELLED','EXPIRED')
        """ + AFTER_BOOKING)
    List<Booking> calendarPage(@Param("owner") UUID owner,@Param("seeking") boolean seeking,@Param("hasTime") boolean hasTime,
            @Param("afterTime") java.time.ZonedDateTime afterTime,@Param("afterId") UUID afterId,org.springframework.data.domain.Pageable page);

    List<Booking> findByRenterUserId(UUID renterUserId);

    @Query("select b from Booking b where b.id = :id and (b.renterUserId = :caller or b.listing.ownerUserId = :caller)")
    Optional<Booking> findVisibleBooking(@Param("id") UUID id, @Param("caller") UUID caller);

    interface StatusChange {
        String getStatus();
        java.time.Instant getChangedAt();
    }

    @Query(value = "SELECT status, changed_at AS \"changedAt\" FROM rental_schema.booking_status_history WHERE booking_id=:id ORDER BY id", nativeQuery = true)
    List<StatusChange> getHistory(@Param("id") UUID id);

    List<Booking> findByListingId(UUID listingId);

    // Also serialize first uses of a key, before a booking row exists.
    @Query(value = "SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(:scope, 0))", nativeQuery = true)
    int lockBookingIntent(@Param("scope") String scope);

    Optional<Booking> findByRenterUserIdAndIdempotencyKey(UUID renterUserId, String idempotencyKey);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "listing")
    List<Booking> findByListingOwnerUserIdOrderByCreatedAtDesc(UUID ownerUserId);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "listing")
    List<Booking> findByListingOwnerUserIdAndStatusOrderByCreatedAtDesc(UUID ownerUserId, BookingStatus status);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "listing")
    List<Booking> findByListingOwnerUserIdAndListingIdOrderByCreatedAtDesc(UUID ownerUserId, UUID listingId);

    Optional<Booking> findByIdAndListingOwnerUserId(UUID id, UUID ownerUserId);

    long countByListingOwnerUserId(UUID ownerUserId);

    long countByListingOwnerUserIdAndStatus(UUID ownerUserId, BookingStatus status);

    @Query("SELECT b.listing.id, COUNT(b), COALESCE(SUM(CASE WHEN b.currency='INR' THEN b.totalAmount ELSE 0 END), 0) FROM Booking b WHERE b.listing.ownerUserId = :ownerUserId AND b.status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED') GROUP BY b.listing.id")
    List<Object[]> findPerformancePerListingByOwner(@Param("ownerUserId") UUID ownerUserId);
}
