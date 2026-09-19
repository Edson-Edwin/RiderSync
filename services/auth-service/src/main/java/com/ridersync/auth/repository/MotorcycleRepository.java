package com.ridersync.auth.repository;

import com.ridersync.auth.domain.Motorcycle;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface MotorcycleRepository extends JpaRepository<Motorcycle, UUID> {
    List<Motorcycle> findByUserId(UUID userId);
    Optional<Motorcycle> findByIdAndUserId(UUID id, UUID userId);
    List<Motorcycle> findByUserIdAndIsPrimaryTrue(UUID userId);
}
