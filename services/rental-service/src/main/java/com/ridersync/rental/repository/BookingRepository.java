package com.ridersync.rental.repository;

import com.ridersync.rental.domain.Booking;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface BookingRepository extends JpaRepository<Booking, UUID> {
    List<Booking> findByRenterUserId(UUID renterUserId);
    List<Booking> findByListingId(UUID listingId);
    Optional<Booking> findByIdempotencyKey(String idempotencyKey);
}
