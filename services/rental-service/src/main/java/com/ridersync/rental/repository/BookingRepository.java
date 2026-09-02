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
        long getTotalBookings();
        long getPending(); long getConfirmed(); long getActive();
        long getCompleted(); long getCancelled(); long getExpired();
        BigDecimal getTotalRevenue(); BigDecimal getPaidRevenue(); BigDecimal getUnpaidRevenue();
    }

    @Query(value = """
        SELECT COUNT(*) AS "totalBookings",
          COUNT(*) FILTER (WHERE b.status='PENDING') AS pending,
          COUNT(*) FILTER (WHERE b.status='CONFIRMED') AS confirmed,
          COUNT(*) FILTER (WHERE b.status='ACTIVE') AS active,
          COUNT(*) FILTER (WHERE b.status='COMPLETED') AS completed,
          COUNT(*) FILTER (WHERE b.status='CANCELLED') AS cancelled,
          COUNT(*) FILTER (WHERE b.status='EXPIRED') AS expired,
          COALESCE(SUM(b.total_amount) FILTER (WHERE b.status IN ('CONFIRMED','ACTIVE','COMPLETED')),0) AS "totalRevenue",
          COALESCE(SUM(b.total_amount) FILTER (WHERE b.payment_status='PAID'),0) AS "paidRevenue",
          COALESCE(SUM(b.total_amount) FILTER (WHERE b.payment_status='UNPAID' AND b.status!='CANCELLED'),0) AS "unpaidRevenue"
        FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
        WHERE l.owner_user_id=:owner
        """, nativeQuery = true)
    OwnerTotals summarizeOwner(@Param("owner") UUID owner);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "listing")
    List<Booking> findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(UUID ownerUserId, List<BookingStatus> statuses);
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

    @Query("SELECT COALESCE(SUM(b.totalAmount), 0) FROM Booking b WHERE b.listing.ownerUserId = :ownerUserId AND b.status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED')")
    BigDecimal sumTotalRevenueByOwner(@Param("ownerUserId") UUID ownerUserId);

    @Query("SELECT COALESCE(SUM(b.totalAmount), 0) FROM Booking b WHERE b.listing.ownerUserId = :ownerUserId AND b.paymentStatus = 'PAID'")
    BigDecimal sumPaidRevenueByOwner(@Param("ownerUserId") UUID ownerUserId);

    @Query("SELECT COALESCE(SUM(b.totalAmount), 0) FROM Booking b WHERE b.listing.ownerUserId = :ownerUserId AND b.paymentStatus = 'UNPAID' AND b.status != 'CANCELLED'")
    BigDecimal sumUnpaidAmountByOwner(@Param("ownerUserId") UUID ownerUserId);

    @Query("SELECT b.listing.id, COUNT(b), COALESCE(SUM(b.totalAmount), 0) FROM Booking b WHERE b.listing.ownerUserId = :ownerUserId AND b.status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED') GROUP BY b.listing.id")
    List<Object[]> findPerformancePerListingByOwner(@Param("ownerUserId") UUID ownerUserId);
}
