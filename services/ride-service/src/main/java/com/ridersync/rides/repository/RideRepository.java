package com.ridersync.rides.repository;

import com.ridersync.rides.domain.Ride;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideRepository extends JpaRepository<Ride, UUID> {
    List<Ride> findByCreatorId(UUID creatorId);
    List<Ride> findByStatus(String status);
    Optional<Ride> findByJoinCode(String joinCode);
    List<Ride> findByPrivacy(String privacy);
    List<Ride> findByStatusAndPrivacy(String status, String privacy);

    @org.springframework.data.jpa.repository.Query("SELECT DISTINCT r FROM Ride r WHERE r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED')")
    List<Ride> findRidesByUserId(@org.springframework.data.repository.query.Param("userId") UUID userId);

    @org.springframework.data.jpa.repository.Query("SELECT DISTINCT r FROM Ride r WHERE r.status = :status AND (r.creatorId = :userId OR r.id IN (SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED'))")
    List<Ride> findRidesByUserIdAndStatus(@org.springframework.data.repository.query.Param("userId") UUID userId, @org.springframework.data.repository.query.Param("status") String status);


    @org.springframework.data.jpa.repository.Query(value = "SELECT TO_CHAR(created_at, 'YYYY-MM-DD') as date, COUNT(id) as count " +
                   "FROM rides_schema.rides " +
                   "WHERE created_at >= :startDate " +
                   "GROUP BY TO_CHAR(created_at, 'YYYY-MM-DD') " +
                   "ORDER BY date ASC", nativeQuery = true)
    java.util.List<com.ridersync.rides.dto.DailyCount> getRideGrowthStats(@org.springframework.data.repository.query.Param("startDate") java.time.ZonedDateTime startDate);
}
