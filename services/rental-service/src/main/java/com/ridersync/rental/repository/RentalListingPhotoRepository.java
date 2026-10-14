package com.ridersync.rental.repository;

import com.ridersync.rental.domain.RentalListingPhoto;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface RentalListingPhotoRepository extends JpaRepository<RentalListingPhoto, UUID> {
    List<RentalListingPhoto> findByListingIdInOrderByDisplayOrderAsc(List<UUID> listingIds);
    List<RentalListingPhoto> findByListingIdOrderByDisplayOrderAsc(UUID listingId);
}
