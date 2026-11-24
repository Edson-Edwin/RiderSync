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
import com.ridersync.rental.service.PickupScheduleService;
import com.ridersync.rental.service.RentalListingService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
public class RentalListingCrudTest {

    @Mock
    private RentalListingRepository rentalListingRepository;

    @Mock
    private AgencyRepository agencyRepository;

    @Mock
    private RentalListingPhotoRepository rentalListingPhotoRepository;

    @Mock
    private OutboxEventRepository outboxEventRepository;

    @Mock
    private PickupScheduleService pickupSchedules;

    @InjectMocks
    private RentalListingService rentalListingService;

    @Test
    void testCreateListingWithSnapshot() {
        UUID ownerId = UUID.randomUUID();
        UUID motoId = UUID.randomUUID();

        RentalListingDto dto = new RentalListingDto();
        dto.setMotorcycleId(motoId);
        dto.setListingType(ListingType.AGENCY);
        dto.setDailyPrice(BigDecimal.valueOf(1800));
        dto.setMake("Royal Enfield");
        dto.setModel("Himalayan 450");
        dto.setYear(2024);
        dto.setLatitude(0.0);
        dto.setLongitude(0.0);
        dto.setDisplacementCc(452);
        
        dto.setHasRentalPermission(true);
        UUID agencyId = UUID.randomUUID();
        dto.setAgencyId(agencyId);
        com.ridersync.rental.domain.Agency mockAgency = new com.ridersync.rental.domain.Agency();
        mockAgency.setId(agencyId);
        mockAgency.setName("Test Agency");
        mockAgency.setOwnerUserId(ownerId);
        when(agencyRepository.findById(agencyId)).thenReturn(Optional.of(mockAgency));

        when(rentalListingRepository.save(any(RentalListing.class))).thenAnswer(invocation -> {
            RentalListing saved = invocation.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });

        RentalListingDto result = rentalListingService.createListing(dto, ownerId);

        assertNotNull(result);
        assertEquals("Royal Enfield", result.getMake());
        assertEquals("Himalayan 450", result.getModel());
        assertEquals(2024, result.getYear());
        assertEquals("Royal Enfield Himalayan 450 (2024)", result.getBikeTitle());
        assertEquals(ListingStatus.ACTIVE, result.getStatus());
        verify(outboxEventRepository).save(any());
    }

    @Test
    void testGetListingByIdIncludesPhotosAndSnapshot() {
        UUID listingId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();

        RentalListing listing = new RentalListing();
        listing.setId(listingId);
        listing.setOwnerUserId(ownerId);
        listing.setMake("KTM");
        listing.setModel("390 Adventure");
        listing.setYear(2023);
        listing.setBikeTitle("KTM 390 Adventure (2023)");
        listing.setDailyPrice(BigDecimal.valueOf(2200));
        listing.setStatus(ListingStatus.ACTIVE);
        listing.setListingType(ListingType.AGENCY);
        var photo = new RentalListingPhoto();
        photo.setId(UUID.randomUUID());
        photo.setListing(listing);
        photo.setMediaUrl("https://example.com/ktm.png");
        photo.setDisplayOrder(2);

        when(rentalListingRepository.findById(listingId)).thenReturn(Optional.of(listing));
        when(rentalListingPhotoRepository.findByListingIdOrderByDisplayOrderAsc(listingId)).thenReturn(List.of(photo));

        RentalListingDto result = rentalListingService.getListingById(listingId, null);

        assertNotNull(result);
        assertEquals("KTM", result.getMake());
        assertEquals("390 Adventure", result.getModel());
        assertEquals(BigDecimal.valueOf(2200), result.getDailyPrice());
        assertNull(result.getPickupSchedule());
        assertEquals(1, result.getPhotos().size());
        var returnedPhoto = result.getPhotos().getFirst();
        assertEquals(photo.getId(), returnedPhoto.getId());
        assertEquals(listingId, returnedPhoto.getListingId());
        assertEquals(photo.getMediaUrl(), returnedPhoto.getMediaUrl());
        assertEquals(2, returnedPhoto.getDisplayOrder());
    }
}
