package com.ridersync.rental.repository;

import com.ridersync.rental.domain.Agency;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface AgencyRepository extends JpaRepository<Agency, UUID> {
    Optional<Agency> findByOwnerUserId(UUID ownerUserId);

    @Query(value = "SELECT * FROM rental_schema.agencies a WHERE a.deleted_at IS NULL AND a.location IS NOT NULL AND ST_DWithin(a.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :radiusMeters)", nativeQuery = true)
    List<Agency> findNearbyAgencies(@Param("lon") double lon, @Param("lat") double lat, @Param("radiusMeters") double radiusMeters);
}
