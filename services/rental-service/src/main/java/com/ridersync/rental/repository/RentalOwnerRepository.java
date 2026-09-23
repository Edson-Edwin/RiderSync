package com.ridersync.rental.repository;

import com.ridersync.rental.domain.RentalOwner;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.UUID;

@Repository
public interface RentalOwnerRepository extends JpaRepository<RentalOwner, UUID> {
}
