package com.ridersync.rides.repository;

import com.ridersync.rides.domain.StopPlan;
import com.ridersync.rides.domain.Waypoint;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface WaypointRepository extends JpaRepository<Waypoint, UUID> {
    record PageWaypoint(UUID rideId, UUID id, Integer order, String name, Double latitude,
                        Double longitude, Boolean stopover, StopPlan stopPlan) {}

    @Query("""
            SELECT new com.ridersync.rides.repository.WaypointRepository$PageWaypoint(
                w.ride.id, w.id, w.sequenceOrder, w.locationName, w.latitude, w.longitude, w.isStopover, w.stopPlan)
            FROM Waypoint w WHERE w.ride.id IN :ids ORDER BY w.ride.id, w.sequenceOrder
            """)
    List<PageWaypoint> findPageWaypoints(@Param("ids") List<UUID> ids);

    List<Waypoint> findByRideIdOrderBySequenceOrderAsc(UUID rideId);
    void deleteByRideId(UUID rideId);
}
