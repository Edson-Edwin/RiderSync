package com.ridersync.rental.repository;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.RentalListing;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RentalListingRepository extends JpaRepository<RentalListing, UUID> {
    List<RentalListing> findByOwnerUserId(UUID ownerUserId);

    Optional<RentalListing> findByIdAndOwnerUserId(UUID id, UUID ownerUserId);

    long countByOwnerUserId(UUID ownerUserId);

    long countByOwnerUserIdAndStatus(UUID ownerUserId, ListingStatus status);

    List<RentalListing> findByAgencyId(UUID agencyId);
    
    @Query(value = "SELECT * FROM rental_schema.rental_listings r WHERE r.status = 'ACTIVE' AND ST_DWithin(r.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :radiusMeters)", nativeQuery = true)
    List<RentalListing> findNearbyActiveListings(@Param("lon") double lon, @Param("lat") double lat, @Param("radiusMeters") double radiusMeters);
}
