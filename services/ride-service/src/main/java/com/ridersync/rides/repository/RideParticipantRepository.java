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
    long countByRideId(UUID rideId);
    List<RideParticipant> findByUserId(UUID userId);
    Optional<RideParticipant> findByRideIdAndUserId(UUID rideId, UUID userId);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("SELECT p FROM RideParticipant p WHERE p.rideId = :rideId AND p.userId = :userId")
    Optional<RideParticipant> findForUpdate(@org.springframework.data.repository.query.Param("rideId") UUID rideId, @org.springframework.data.repository.query.Param("userId") UUID userId);
    void deleteByRideIdAndUserId(UUID rideId, UUID userId);
}
