package com.ridersync.rental.repository;

import com.ridersync.rental.domain.RentalListing;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface RentalListingRepository extends JpaRepository<RentalListing, UUID> {
    List<RentalListing> findByOwnerUserId(UUID ownerUserId);
    
    @Query(value = "SELECT * FROM rental_schema.rental_listings r WHERE r.status = 'ACTIVE' AND ST_DWithin(r.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :radiusMeters)", nativeQuery = true)
    List<RentalListing> findNearbyActiveListings(@Param("lon") double lon, @Param("lat") double lat, @Param("radiusMeters") double radiusMeters);
}
