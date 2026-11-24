package com.ridersync.rides.repository;

import com.ridersync.rides.domain.RideParticipant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideParticipantRepository extends JpaRepository<RideParticipant, UUID> {
    @org.springframework.data.jpa.repository.Query("SELECT p.rideId FROM RideParticipant p WHERE p.userId = :userId AND p.status = 'ACCEPTED' AND p.rideId IN :ids")
    List<UUID> findAcceptedRideIds(@org.springframework.data.repository.query.Param("userId") UUID userId, @org.springframework.data.repository.query.Param("ids") List<UUID> ids);

    List<RideParticipant> findByRideId(UUID rideId);
    @org.springframework.data.jpa.repository.Query(value="SELECT rides_schema.occupied_seats(:rideId)", nativeQuery=true)
    long countByRideId(@org.springframework.data.repository.query.Param("rideId") UUID rideId);
    @org.springframework.data.jpa.repository.Query(value="""
        SELECT count(*) FROM rides_schema.ride_participants p
        JOIN rides_schema.ride_participants me ON me.ride_id=p.ride_id AND me.user_id=:userId
        WHERE p.ride_id=:rideId AND p.status='WAITLISTED' AND p.queue_order<=me.queue_order
        """,nativeQuery=true)
    long queuePosition(@org.springframework.data.repository.query.Param("rideId") UUID rideId,
                       @org.springframework.data.repository.query.Param("userId") UUID userId);
    @org.springframework.data.jpa.repository.Query(value="""
        SELECT me.ride_id,count(*) FROM rides_schema.ride_participants me JOIN rides_schema.ride_participants p
        ON me.ride_id=p.ride_id AND p.queue_order<=me.queue_order AND p.status='WAITLISTED'
        WHERE me.user_id=:userId AND me.status='WAITLISTED' GROUP BY me.ride_id
        """,nativeQuery=true)
    List<Object[]> waitingPositions(@org.springframework.data.repository.query.Param("userId") UUID userId);

    List<RideParticipant> findByUserIdAndStatusIn(UUID userId, List<String> statuses);
    Optional<RideParticipant> findByRideIdAndUserId(UUID rideId, UUID userId);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("SELECT p FROM RideParticipant p WHERE p.rideId = :rideId AND p.userId = :userId")
    Optional<RideParticipant> findForUpdate(@org.springframework.data.repository.query.Param("rideId") UUID rideId, @org.springframework.data.repository.query.Param("userId") UUID userId);
    @org.springframework.data.jpa.repository.Query(value="""
        SELECT EXISTS(SELECT 1 FROM rides_schema.ride_moderation_removals WHERE ride_id=:ride AND user_id=:user)
        """,nativeQuery=true)
    boolean wasRemoved(@org.springframework.data.repository.query.Param("ride") UUID ride,
                       @org.springframework.data.repository.query.Param("user") UUID user);

    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value="""
        INSERT INTO rides_schema.ride_moderation_removals(ride_id,user_id)
        SELECT ride_id,user_id FROM rides_schema.ride_participants WHERE ride_id=:ride AND user_id=:user
        ON CONFLICT DO NOTHING
        """,nativeQuery=true)
    void recordRemoval(@org.springframework.data.repository.query.Param("ride") UUID ride,
                       @org.springframework.data.repository.query.Param("user") UUID user);

    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value="""
        DELETE FROM rides_schema.ride_moderation_removals WHERE ride_id=:ride AND user_id=:user
        """,nativeQuery=true)
    void clearRemoval(@org.springframework.data.repository.query.Param("ride") UUID ride,
                      @org.springframework.data.repository.query.Param("user") UUID user);

    void deleteByRideIdAndUserId(UUID rideId, UUID userId);
}
