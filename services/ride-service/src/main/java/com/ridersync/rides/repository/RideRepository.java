package com.ridersync.rides.repository;

import com.ridersync.rides.domain.Ride;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideRepository extends JpaRepository<Ride, UUID> {
    List<Ride> findByCreatorId(UUID creatorId);
    List<Ride> findByStatus(String status);
    Optional<Ride> findByJoinCode(String joinCode);
    List<Ride> findByPrivacy(String privacy);
    List<Ride> findByStatusAndPrivacy(String status, String privacy);

    /** Single-ride fetch that eagerly loads waypoints via JOIN FETCH (avoids LazyInitializationException). */
    @Query("SELECT r FROM Ride r LEFT JOIN FETCH r.waypoints WHERE r.id = :id")
    Optional<Ride> findByIdWithWaypoints(@Param("id") UUID id);

    @Query("SELECT DISTINCT r FROM Ride r WHERE r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED')")
    List<Ride> findRidesByUserId(@Param("userId") UUID userId);

    @Query("SELECT DISTINCT r FROM Ride r WHERE r.status = :status AND (r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED'))")
    List<Ride> findRidesByUserIdAndStatus(@Param("userId") UUID userId, @Param("status") String status);

    /**
     * Batch participant count for a list of ride IDs.
     * Returns a list of [rideId, count] object arrays to populate the participantCount field
     * without issuing N individual queries.
     */
    @Query("SELECT p.rideId, COUNT(p) FROM RideParticipant p WHERE p.rideId IN :rideIds AND p.status = 'ACCEPTED' GROUP BY p.rideId")
    List<Object[]> countParticipantsByRideIds(@Param("rideIds") List<UUID> rideIds);

    /**
     * Atomic conditional status update for ride state transitions.
     * Returns the number of rows updated (1 on success, 0 if precondition not met — ride already started or not found).
     */
    @Modifying
    @Query("UPDATE Ride r SET r.status = :newStatus WHERE r.id = :rideId AND r.status IN :allowedStatuses")
    int updateStatusConditional(
        @Param("rideId") UUID rideId,
        @Param("newStatus") String newStatus,
        @Param("allowedStatuses") List<String> allowedStatuses
    );

    @Query(value = "SELECT TO_CHAR(created_at, 'YYYY-MM-DD') as date, COUNT(id) as count " +
                   "FROM rides_schema.rides " +
                   "WHERE created_at >= :startDate " +
                   "GROUP BY TO_CHAR(created_at, 'YYYY-MM-DD') " +
                   "ORDER BY date ASC", nativeQuery = true)
    java.util.List<com.ridersync.rides.dto.DailyCount> getRideGrowthStats(@Param("startDate") java.time.ZonedDateTime startDate);
}
