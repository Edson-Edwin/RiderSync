package com.ridersync.rides.repository;

import com.ridersync.rides.domain.Ride;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideRepository extends JpaRepository<Ride, UUID> {
    interface MembershipView {
        UUID getRideId(); UUID getCreatorId(); UUID getUserId();
        String getRole(); String getStatus(); String getPrivacy();
    }

    @Query("SELECT r.id AS rideId, r.creatorId AS creatorId, r.privacy AS privacy, p.userId AS userId, p.role AS role, p.status AS status " +
           "FROM Ride r LEFT JOIN RideParticipant p ON p.rideId=r.id AND p.userId=:userId WHERE r.id=:rideId")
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

    String VISIBLE_FILTER = "FROM Ride r WHERE (:status IS NULL OR r.status = :status) " +
           "AND ((:mine = true AND (r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED'))) OR (:mine = false AND r.privacy = 'PUBLIC')) " +
           "AND (:view = 'all' OR (:view = 'upcoming' AND r.status <> 'COMPLETED') OR (:view = 'history' AND r.status = 'COMPLETED')) " +
           "AND (:search = '' OR LOWER(r.title) LIKE CONCAT('%', :search, '%') OR LOWER(r.description) LIKE CONCAT('%', :search, '%') OR LOWER(r.startLocationName) LIKE CONCAT('%', :search, '%') OR LOWER(r.endLocationName) LIKE CONCAT('%', :search, '%')) " ;

    record PageRide(Ride ride, long occupiedSeats, boolean joined) {}

    // Limit IDs first so deep pages never calculate seat counts for skipped rides.
    @Query("""
            SELECT new com.ridersync.rides.repository.RideRepository$PageRide(
                page, cast(function('rides_schema.occupied_seats', page.id) as long),
                exists (SELECT 1 FROM RideParticipant member
                        WHERE member.rideId = page.id AND member.userId = :userId AND member.status = 'ACCEPTED'))
            FROM Ride page WHERE page.id IN (SELECT r.id
            """ + VISIBLE_FILTER + """
                ORDER BY r.createdAt DESC, r.id DESC LIMIT :limit OFFSET :offset)
            ORDER BY page.createdAt DESC, page.id DESC
            """)
    List<PageRide> findVisibleRides(@Param("status") String status, @Param("mine") boolean mine,
                                    @Param("userId") UUID userId, @Param("search") String search,
                                    @Param("view") String view, @Param("limit") int limit, @Param("offset") int offset);

    @Query("SELECT COUNT(r) " + VISIBLE_FILTER)
    long countVisibleRides(@Param("status") String status, @Param("mine") boolean mine, @Param("userId") UUID userId, @Param("search") String search, @Param("view") String view);

    @Query("SELECT r.status, COUNT(r), COALESCE(SUM(r.totalDistanceKm), 0), COALESCE(SUM(r.estimatedDurationMin), 0) FROM Ride r WHERE r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED') GROUP BY r.status")
    List<Object[]> aggregateUserRides(@Param("userId") UUID userId);

    /** Single-ride fetch that eagerly loads waypoints via JOIN FETCH (avoids LazyInitializationException). */
    @Query("SELECT r FROM Ride r LEFT JOIN FETCH r.waypoints WHERE r.id = :id")
    Optional<Ride> findByIdWithWaypoints(@Param("id") UUID id);

    @Query("SELECT DISTINCT r FROM Ride r WHERE r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED')")
    List<Ride> findRidesByUserId(@Param("userId") UUID userId);

    @Query("SELECT DISTINCT r FROM Ride r WHERE r.status = :status AND (r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED'))")
    List<Ride> findRidesByUserIdAndStatus(@Param("userId") UUID userId, @Param("status") String status);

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
