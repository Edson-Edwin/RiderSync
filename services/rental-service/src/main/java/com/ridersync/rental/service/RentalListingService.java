package com.ridersync.rental.service;

import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class RentalListingService {
    private final RentalListingRepository rentalListingRepository;
    private final AgencyRepository agencyRepository;
    private final GeometryFactory geometryFactory = new GeometryFactory();

    public RentalListingService(RentalListingRepository rentalListingRepository, AgencyRepository agencyRepository) {
        this.rentalListingRepository = rentalListingRepository;
        this.agencyRepository = agencyRepository;
    }

    @Transactional
    public RentalListingDto createListing(RentalListingDto dto, UUID ownerUserId) {
        RentalListing listing = new RentalListing();
        listing.setMotorcycleId(dto.getMotorcycleId());
        listing.setOwnerUserId(ownerUserId);
        listing.setListingType(dto.getListingType());
        listing.setStatus(dto.getStatus());
        
        if (dto.getListingType() == ListingType.AGENCY) {
            if (dto.getAgencyId() == null) {
                throw new IllegalArgumentException("Agency ID must be provided for AGENCY listings");
            }
            Agency agency = agencyRepository.findById(dto.getAgencyId())
                    .orElseThrow(() -> new IllegalArgumentException("Agency not found"));
            if (!agency.getOwnerUserId().equals(ownerUserId)) {
                throw new SecurityException("User does not own this agency");
            }
            listing.setAgency(agency);
        }

        if (dto.getLongitude() != null && dto.getLatitude() != null) {
            org.locationtech.jts.geom.Point point = geometryFactory.createPoint(new Coordinate(dto.getLongitude(), dto.getLatitude()));
            point.setSRID(4326);
            listing.setLocation(point);
        }

        listing.setHourlyPrice(dto.getHourlyPrice());
        listing.setDailyPrice(dto.getDailyPrice());
        listing.setMonthlyPrice(dto.getMonthlyPrice());

        listing = rentalListingRepository.save(listing);
        dto.setId(listing.getId());
        dto.setOwnerUserId(ownerUserId);
        return dto;
    }

    public List<RentalListingDto> findNearbyActiveListings(double lon, double lat, double radiusMeters) {
        return rentalListingRepository.findNearbyActiveListings(lon, lat, radiusMeters)
                .stream().map(this::toDto).collect(Collectors.toList());
    }

    private RentalListingDto toDto(RentalListing listing) {
        RentalListingDto dto = new RentalListingDto();
        dto.setId(listing.getId());
        dto.setMotorcycleId(listing.getMotorcycleId());
        dto.setOwnerUserId(listing.getOwnerUserId());
        if (listing.getAgency() != null) {
            dto.setAgencyId(listing.getAgency().getId());
        }
        dto.setListingType(listing.getListingType());
        dto.setStatus(listing.getStatus());
        if (listing.getLocation() != null) {
            dto.setLongitude(listing.getLocation().getX());
            dto.setLatitude(listing.getLocation().getY());
        }
        dto.setHourlyPrice(listing.getHourlyPrice());
        dto.setDailyPrice(listing.getDailyPrice());
        dto.setMonthlyPrice(listing.getMonthlyPrice());
        return dto;
    }
}
