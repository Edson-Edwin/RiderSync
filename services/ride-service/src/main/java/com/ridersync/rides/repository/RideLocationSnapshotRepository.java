package com.ridersync.rides.repository;

import com.ridersync.rides.domain.RideLocationSnapshot;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideLocationSnapshotRepository extends JpaRepository<RideLocationSnapshot, UUID> {
    @org.springframework.data.jpa.repository.Modifying(clearAutomatically = true, flushAutomatically = true)
    @org.springframework.data.jpa.repository.Query(value = """
        INSERT INTO rides_schema.ride_location_snapshots
          (id, ride_id, user_id, latitude, longitude, speed_kmh, heading, created_at, updated_at, observed_at)
        VALUES (:id, :ride, :user, :lat, :lon, :speed, :heading, now(), now(), :observed)
        ON CONFLICT (ride_id, user_id) DO UPDATE SET
          latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude,
          speed_kmh=EXCLUDED.speed_kmh, heading=EXCLUDED.heading,
          updated_at=now(), observed_at=EXCLUDED.observed_at
        WHERE ride_location_snapshots.observed_at <= EXCLUDED.observed_at
        """, nativeQuery = true)
    int upsertLatest(@org.springframework.data.repository.query.Param("id") UUID id,
            @org.springframework.data.repository.query.Param("ride") UUID ride,
            @org.springframework.data.repository.query.Param("user") UUID user,
            @org.springframework.data.repository.query.Param("lat") double latitude,
            @org.springframework.data.repository.query.Param("lon") double longitude,
            @org.springframework.data.repository.query.Param("speed") double speed,
            @org.springframework.data.repository.query.Param("heading") double heading,
            @org.springframework.data.repository.query.Param("observed") java.time.ZonedDateTime observedAt);
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query("delete from RideLocationSnapshot s where s.observedAt < :cutoff")
    int deleteObservedBefore(@org.springframework.data.repository.query.Param("cutoff") java.time.ZonedDateTime cutoff);

    List<RideLocationSnapshot> findByRideId(UUID rideId);
    Optional<RideLocationSnapshot> findByRideIdAndUserId(UUID rideId, UUID userId);
    Optional<RideLocationSnapshot> findByRideIdAndUserIdAndObservedAtAfter(
            UUID rideId, UUID userId, java.time.ZonedDateTime cutoff);
    void deleteByRideIdAndUserId(UUID rideId, UUID userId);
}
