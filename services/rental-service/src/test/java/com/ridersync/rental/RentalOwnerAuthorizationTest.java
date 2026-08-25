package com.ridersync.rental;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.domain.RentalListingPhoto;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.OutboxEventRepository;
import com.ridersync.rental.repository.RentalListingPhotoRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.service.RentalListingService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
public class RentalOwnerAuthorizationTest {

    @Mock
    private RentalListingRepository rentalListingRepository;

    @Mock
    private AgencyRepository agencyRepository;

    @Mock
    private RentalListingPhotoRepository rentalListingPhotoRepository;

    @Mock
    private OutboxEventRepository outboxEventRepository;

    @InjectMocks
    private RentalListingService rentalListingService;

    private UUID ownerId;
    private UUID attackerId;
    private UUID listingId;
    private RentalListing listing;

    @BeforeEach
    void setUp() {
        ownerId = UUID.randomUUID();
        attackerId = UUID.randomUUID();
        listingId = UUID.randomUUID();

        listing = new RentalListing();
        listing.setId(listingId);
        listing.setOwnerUserId(ownerId);
        listing.setStatus(ListingStatus.ACTIVE);
        listing.setListingType(ListingType.AGENCY);
        listing.setDailyPrice(BigDecimal.valueOf(1500));
        listing.setBikeTitle("Royal Enfield Himalayan 450");
    }

    @Test
    void testAttackerCannotUpdateListing() {
        when(rentalListingRepository.findForUpdate(listingId)).thenReturn(Optional.of(listing));

        RentalListingDto updateDto = new RentalListingDto();
        updateDto.setDailyPrice(BigDecimal.valueOf(500));

        assertThrows(SecurityException.class, () -> {
            rentalListingService.updateListing(listingId, attackerId, updateDto);
        });
    }

    @Test
    void testAttackerCannotUpdateListingStatus() {
        when(rentalListingRepository.findForUpdate(listingId)).thenReturn(Optional.of(listing));

        assertThrows(SecurityException.class, () -> {
            rentalListingService.updateListingStatus(listingId, attackerId, ListingStatus.INACTIVE);
        });
    }

    @Test
    void testAttackerCannotDeleteListing() {
        when(rentalListingRepository.findById(listingId)).thenReturn(Optional.of(listing));

        assertThrows(SecurityException.class, () -> {
            rentalListingService.deleteListing(listingId, attackerId);
        });
    }

    @Test
    void testAttackerCannotAddPhoto() {
        when(rentalListingRepository.findById(listingId)).thenReturn(Optional.of(listing));

        assertThrows(SecurityException.class, () -> {
            rentalListingService.addPhoto(listingId, attackerId, "https://cdn.example.com/hacked.png", 0);
        });
    }

    @Test
    void testAttackerCannotDeletePhoto() {
        when(rentalListingRepository.findById(listingId)).thenReturn(Optional.of(listing));

        UUID photoId = UUID.randomUUID();

        assertThrows(SecurityException.class, () -> {
            rentalListingService.deletePhoto(listingId, photoId, attackerId);
        });
    }

    @Test
    void testOwnerCanSuccessfullyUpdateStatus() {
        when(rentalListingRepository.findForUpdate(listingId)).thenReturn(Optional.of(listing));

        rentalListingService.updateListingStatus(listingId, ownerId, ListingStatus.INACTIVE);

        verify(rentalListingRepository).save(listing);
        verify(outboxEventRepository).save(any());
    }
}
