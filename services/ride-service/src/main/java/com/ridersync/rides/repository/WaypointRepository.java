package com.ridersync.rides.repository;

import com.ridersync.rides.domain.Waypoint;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface WaypointRepository extends JpaRepository<Waypoint, UUID> {
    List<Waypoint> findByRideIdOrderBySequenceOrderAsc(UUID rideId);
    void deleteByRideId(UUID rideId);
}
