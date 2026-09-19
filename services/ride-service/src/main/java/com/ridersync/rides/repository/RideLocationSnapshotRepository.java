package com.ridersync.rides.repository;

import com.ridersync.rides.domain.RideLocationSnapshot;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideLocationSnapshotRepository extends JpaRepository<RideLocationSnapshot, UUID> {
    List<RideLocationSnapshot> findByRideId(UUID rideId);
    Optional<RideLocationSnapshot> findByRideIdAndUserId(UUID rideId, UUID userId);
    void deleteByRideIdAndUserId(UUID rideId, UUID userId);
}
