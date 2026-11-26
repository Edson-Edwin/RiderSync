package com.ridersync.rides.repository;

import com.ridersync.rides.domain.Ride;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideRepository extends JpaRepository<Ride, UUID> {
    interface MembershipView {
        Long getChatRevision(); UUID getRideId(); UUID getCreatorId(); UUID getUserId();
        String getRole(); String getStatus(); String getPrivacy();
    }

    @Query(value="""
        SELECT r.id AS "rideId",coalesce(c.revision,0) AS "chatRevision",r.creator_id AS "creatorId",
               r.privacy,p.user_id AS "userId",p.role,p.status
        FROM rides_schema.rides r
        LEFT JOIN rides_schema.ride_participants p ON p.ride_id=r.id AND p.user_id=:userId
        LEFT JOIN rides_schema.chat_roster_revisions c ON c.ride_id=r.id
        WHERE r.id=:rideId
        """,nativeQuery=true)
    Optional<MembershipView> findMembership(@Param("rideId") UUID rideId, @Param("userId") UUID userId);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM Ride r WHERE r.id=:id")
    Optional<Ride> findForUpdate(@Param("id") UUID id);

    // Serialize membership changes with handovers and record the actor for departure history.
    @Query(value = "SELECT set_config('rides.actor', cast(:actor AS text), true) FROM rides_schema.rides WHERE id=:rideId FOR UPDATE", nativeQuery = true)
    Optional<String> lockMembershipChanges(@Param("rideId") UUID rideId, @Param("actor") UUID actor);

    @Query(value = "SELECT rides_schema.roll_call_transition_error(:rideId,:target)", nativeQuery = true)
    Optional<String> rollCallTransitionIssue(@Param("rideId") UUID rideId, @Param("target") String target);

    List<Ride> findByCreatorId(UUID creatorId);
    List<Ride> findByStatus(String status);
    Optional<Ride> findByJoinCode(String joinCode);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM Ride r WHERE r.joinCode=:code AND r.privacy='PRIVATE'")
    Optional<Ride> findPrivateForJoin(@Param("code") String code);

    List<Ride> findByPrivacy(String privacy);
    List<Ride> findByStatusAndPrivacy(String status, String privacy);

    String UPCOMING = "(r.status IN ('PLANNED','PUBLISHED') AND (r.immediateDeparture = true OR r.scheduledAt > :asOf))";
    String OVERDUE = "(r.status IN ('PLANNED','PUBLISHED') AND r.scheduledAt <= :asOf)";
    String ACTIVE = "(r.status = 'ACTIVE')";
    String MEMBER = "(r.creatorId = :userId OR EXISTS (SELECT p.id FROM RideParticipant p " +
            "WHERE p.rideId = r.id AND p.userId = :userId AND p.status = 'ACCEPTED'))";
    String VISIBLE_FILTER = "FROM Ride r WHERE (:status IS NULL OR r.status = :status) " +
            "AND ((:mine = true AND " + MEMBER + ") OR (:mine = false AND r.privacy = 'PUBLIC')) " +
            "AND (:view = 'all' OR (:view = 'upcoming' AND " + UPCOMING + ") OR (:view = 'overdue' AND " + OVERDUE +
            ") OR (:view = 'active' AND " + ACTIVE + ") OR (:view = 'history' AND r.status IN ('COMPLETED','CANCELLED'))) " +
            "AND (:search = '' OR LOWER(r.title) LIKE CONCAT('%', :search, '%') OR LOWER(r.description) LIKE CONCAT('%', :search, '%') " +
            "OR LOWER(r.startLocationName) LIKE CONCAT('%', :search, '%') OR LOWER(r.endLocationName) LIKE CONCAT('%', :search, '%'))";

    @Query("SELECT r.id " + VISIBLE_FILTER + " ORDER BY r.createdAt DESC, r.id DESC")
    List<UUID> findVisibleRideIds(@Param("status") String status, @Param("mine") boolean mine,
            @Param("userId") UUID userId, @Param("search") String search, @Param("view") String view,
            @Param("asOf") ZonedDateTime asOf, org.springframework.data.domain.Pageable pageable);

    @Query("SELECT COUNT(r) " + VISIBLE_FILTER)
    long countVisibleRides(@Param("status") String status, @Param("mine") boolean mine, @Param("userId") UUID userId,
            @Param("search") String search, @Param("view") String view, @Param("asOf") ZonedDateTime asOf);

    @Query("SELECT DISTINCT r FROM Ride r LEFT JOIN FETCH r.waypoints WHERE r.id IN :ids")
    List<Ride> findAllWithWaypoints(@Param("ids") List<UUID> ids);

    interface RideStats {
        long getTotal();
        long getCompleted();
        long getUpcoming();
        long getOverdue();
        long getActive();
        double getDistanceKm();
        double getDurationMin();
    }

    @Query("SELECT COUNT(r) AS total, COALESCE(SUM(CASE WHEN r.status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed, " +
            "COALESCE(SUM(CASE WHEN " + UPCOMING + " THEN 1 ELSE 0 END), 0) AS upcoming, " +
            "COALESCE(SUM(CASE WHEN " + OVERDUE + " THEN 1 ELSE 0 END), 0) AS overdue, " +
            "COALESCE(SUM(CASE WHEN " + ACTIVE + " THEN 1 ELSE 0 END), 0) AS active, " +
            "COALESCE(SUM(r.totalDistanceKm), 0) AS distanceKm, COALESCE(SUM(r.estimatedDurationMin), 0) AS durationMin " +
            "FROM Ride r WHERE " + MEMBER)
    RideStats aggregateUserRides(@Param("userId") UUID userId, @Param("asOf") ZonedDateTime asOf);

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
    @Query(value="SELECT id,rides_schema.occupied_seats(id) FROM rides_schema.rides WHERE id IN (:rideIds)", nativeQuery=true)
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
