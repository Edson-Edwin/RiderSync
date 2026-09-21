package com.ridersync.rides.repository;

import com.ridersync.rides.domain.RideParticipant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface RideParticipantRepository extends JpaRepository<RideParticipant, UUID> {
    List<RideParticipant> findByRideId(UUID rideId);
    long countByRideId(UUID rideId);
    List<RideParticipant> findByUserId(UUID userId);
    Optional<RideParticipant> findByRideIdAndUserId(UUID rideId, UUID userId);
    void deleteByRideIdAndUserId(UUID rideId, UUID userId);
}
