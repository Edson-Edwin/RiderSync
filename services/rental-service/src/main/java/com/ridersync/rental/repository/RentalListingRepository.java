package com.ridersync.rental.repository;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.RentalListing;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.ZonedDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RentalListingRepository extends JpaRepository<RentalListing, UUID> {
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from RentalListing r where r.id = :id")
    Optional<RentalListing> findForUpdate(@Param("id") UUID id);

    @Query(value = "SELECT 1 FROM rental_schema.lock_fleet_unit(:id)", nativeQuery = true)
    Integer lockFleetUnit(@Param("id") UUID id);

    @Query(value = "SELECT rental_schema.pickup_schedule_problem(:id,:pickup,:dropoff)", nativeQuery = true)
    Optional<String> pickupScheduleProblem(@Param("id") UUID id, @Param("pickup") ZonedDateTime pickup,
                                           @Param("dropoff") ZonedDateTime dropoff);

    List<RentalListing> findByOwnerUserId(UUID ownerUserId);

    Optional<RentalListing> findByIdAndOwnerUserId(UUID id, UUID ownerUserId);

    long countByOwnerUserId(UUID ownerUserId);

    long countByOwnerUserIdAndStatus(UUID ownerUserId, ListingStatus status);

    List<RentalListing> findByAgencyId(UUID agencyId);
    List<RentalListing> findByAgencyIdAndStatusOrderByCreatedAtDescIdDesc(UUID agencyId, ListingStatus status, org.springframework.data.domain.Pageable pageable);
    
    String ACTIVE_FILTER = "FROM rental_schema.rental_listings r WHERE r.status = 'ACTIVE' AND r.location IS NOT NULL " +
        "AND (:radius <= 0 OR ST_DWithin(r.location, CAST(ST_SetSRID(ST_MakePoint(:lon, :lat),4326) AS geography),:radius)) " +
        "AND (:pricing = 'ALL' OR (:pricing = 'HOURLY' AND r.hourly_price IS NOT NULL) OR (:pricing = 'DAILY' AND r.daily_price IS NOT NULL) OR (:pricing = 'MONTHLY' AND r.monthly_price IS NOT NULL)) " ;

    long countByAgencyIdAndStatus(UUID agencyId, ListingStatus status);

    @Query(value = "SELECT COUNT(*) " + ACTIVE_FILTER, nativeQuery = true)
    long countActive(@Param("lon") double lon, @Param("lat") double lat, @Param("radius") double radius, @Param("pricing") String pricing);

    @Query(value = "SELECT r.* " + ACTIVE_FILTER +
        "ORDER BY CASE WHEN :sort = 'type_agency' THEN CASE WHEN r.listing_type = 'AGENCY' THEN 0 ELSE 1 END END ASC, " +
        "CASE WHEN :sort = 'price_asc' THEN COALESCE(r.daily_price,r.hourly_price,r.monthly_price) END ASC NULLS LAST, " +
        "CASE WHEN :sort = 'price_desc' THEN COALESCE(r.daily_price,r.hourly_price,r.monthly_price) END DESC NULLS LAST, " +
        "r.location <-> CAST(ST_SetSRID(ST_MakePoint(:lon,:lat),4326) AS geography) ASC, r.id ASC LIMIT :limit OFFSET :offset", nativeQuery = true)
    List<RentalListing> findActivePage(@Param("lon") double lon, @Param("lat") double lat, @Param("radius") double radius, @Param("pricing") String pricing, @Param("sort") String sort, @Param("limit") int limit, @Param("offset") int offset);

    @Query(value = "SELECT r.* FROM rental_schema.rental_listings r WHERE r.status = 'ACTIVE' AND r.location IS NOT NULL AND ST_DWithin(r.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :radiusMeters) ORDER BY ST_Distance(r.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)) ASC", nativeQuery = true)
    List<RentalListing> findNearbyActiveListings(@Param("lon") double lon, @Param("lat") double lat, @Param("radiusMeters") double radiusMeters);

    @Query(value = "SELECT r.* FROM rental_schema.rental_listings r WHERE r.status = 'ACTIVE' AND r.location IS NOT NULL ORDER BY ST_Distance(r.location, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)) ASC", nativeQuery = true)
    List<RentalListing> findAllActiveSortedByDistance(@Param("lon") double lon, @Param("lat") double lat);
}
