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
    List<Booking> findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(UUID ownerUserId, List<BookingStatus> statuses);
    List<Booking> findByRenterUserId(UUID renterUserId);

    List<Booking> findByListingId(UUID listingId);

    Optional<Booking> findByIdempotencyKey(String idempotencyKey);

    List<Booking> findByListingOwnerUserIdOrderByCreatedAtDesc(UUID ownerUserId);

    List<Booking> findByListingOwnerUserIdAndStatusOrderByCreatedAtDesc(UUID ownerUserId, BookingStatus status);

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
