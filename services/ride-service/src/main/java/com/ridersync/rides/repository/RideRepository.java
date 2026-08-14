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
}
