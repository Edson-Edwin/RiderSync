package com.ridersync.rental.service;

import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.dto.AgencyDto;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.repository.RentalOwnerRepository;
import org.springframework.context.annotation.Lazy;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class AgencyService {
    private final AgencyRepository agencyRepository;
    private final RentalListingRepository rentalListingRepository;
    private final RentalListingService rentalListingService;
    private final RentalOwnerRepository rentalOwnerRepository;
    private final GeometryFactory geometryFactory = new GeometryFactory();

    public AgencyService(AgencyRepository agencyRepository, 
                         RentalListingRepository rentalListingRepository,
                         @Lazy RentalListingService rentalListingService,
                         RentalOwnerRepository rentalOwnerRepository) {
        this.agencyRepository = agencyRepository;
        this.rentalListingRepository = rentalListingRepository;
        this.rentalListingService = rentalListingService;
        this.rentalOwnerRepository = rentalOwnerRepository;
    }

    @Transactional
    public AgencyDto createAgency(AgencyDto dto, UUID ownerUserId) {
        validate(dto, true);
        if (agencyRepository.findByOwnerUserId(ownerUserId).isPresent()) {
            throw new IllegalStateException("User already has an agency");
        }

        Agency agency = new Agency();
        agency.setOwnerUserId(ownerUserId);
        agency.setName(dto.getName());
        agency.setContactInfo(dto.getContactInfo());
        agency.setLicenseNumber(dto.getLicenseNumber());
        agency.setLicenseValidity(dto.getLicenseValidity());
        agency.setLicensingAuthority(dto.getLicensingAuthority());
        agency.setAddress(dto.getAddress());
        
        if (dto.getLongitude() != null && dto.getLatitude() != null) {
            org.locationtech.jts.geom.Point point = geometryFactory.createPoint(new Coordinate(dto.getLongitude(), dto.getLatitude()));
            point.setSRID(4326);
            agency.setLocation(point);
        }

        agency = agencyRepository.save(agency);
        return toDto(agency);
    }

    @Transactional(readOnly = true)
    public AgencyDto getMyAgency(UUID ownerUserId) {
        Agency agency = agencyRepository.findByOwnerUserId(ownerUserId)
                .orElse(null);
        return agency != null ? toDto(agency) : null;
    }

    @Transactional
    public AgencyDto updateAgency(AgencyDto dto, UUID ownerUserId) {
        validate(dto, false);
        Agency agency = agencyRepository.findByOwnerUserId(ownerUserId)
                .orElseThrow(() -> new IllegalArgumentException("No agency found for user"));

        agency.setVerificationStatus("PENDING");
        if (dto.getName() != null) agency.setName(dto.getName());
        if (dto.getContactInfo() != null) agency.setContactInfo(dto.getContactInfo());
        if (dto.getLicenseNumber() != null) agency.setLicenseNumber(dto.getLicenseNumber());
        if (dto.isLicenseValiditySupplied()) agency.setLicenseValidity(dto.getLicenseValidity());
        if (dto.getLicensingAuthority() != null) agency.setLicensingAuthority(dto.getLicensingAuthority());
        if (dto.getAddress() != null) agency.setAddress(dto.getAddress());

        if (dto.getLongitude() != null && dto.getLatitude() != null) {
            org.locationtech.jts.geom.Point point = geometryFactory.createPoint(new Coordinate(dto.getLongitude(), dto.getLatitude()));
            point.setSRID(4326);
            agency.setLocation(point);
        }

        agency = agencyRepository.save(agency);
        return toDto(agency);
    }

    @Transactional
    public void deleteMyAgency(UUID ownerUserId) {
        agencyRepository.findByOwnerUserId(ownerUserId).ifPresent(agency -> {
            List<RentalListing> listings = rentalListingRepository.findByOwnerUserId(ownerUserId);
            for (RentalListing listing : listings) {
                rentalListingService.deleteListing(listing.getId(), ownerUserId);
            }
            agencyRepository.delete(agency);
        });
        
        rentalOwnerRepository.findById(ownerUserId).ifPresent(rentalOwnerRepository::delete);
    }

    @Transactional(readOnly = true)
    public AgencyDto getAgencyById(UUID id) {
        Agency agency = agencyRepository.findById(id)
                .filter(a -> a.getDeletedAt() == null)
                .orElseThrow(() -> new IllegalArgumentException("Agency not found"));
        return toDto(agency);
    }

    @Transactional(readOnly = true)
    public List<AgencyDto> findNearbyAgencies(double lon, double lat, double radiusMeters) {
        return agencyRepository.findNearbyAgencies(lon, lat, radiusMeters)
                .stream().map(this::toDto).collect(Collectors.toList());
    }

    private void validate(AgencyDto dto, boolean creating) {
        if ((creating || dto.getName() != null) && (dto.getName() == null || dto.getName().isBlank() || dto.getName().length() > 255)) throw new IllegalArgumentException("Agency name is required and must be at most 255 characters");
        Double lat = dto.getLatitude(), lon = dto.getLongitude();
        if ((lat == null) != (lon == null) || (lat != null && (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180))) throw new IllegalArgumentException("Valid latitude and longitude must be supplied together");
        for (String field : new String[]{dto.getLicenseNumber(), dto.getLicensingAuthority()}) if (field != null && field.length() > 255) throw new IllegalArgumentException("License details must be at most 255 characters");
        for (String field : new String[]{dto.getAddress(), dto.getContactInfo()}) if (field != null && field.length() > 4000) throw new IllegalArgumentException("Agency address and contact details must be at most 4000 characters");
    }

    public List<com.ridersync.rental.dto.RentalListingDto> getActiveListings(UUID agencyId, int page, int limit) {
        return rentalListingService.findActiveForAgency(agencyId, page, limit);
    }

    @Transactional(readOnly = true)
    public java.util.Map<String,Object> getActiveListingsPage(UUID agencyId, int page, int limit) {
        return rentalListingService.findAgencyPageWithTotal(agencyId, page, limit);
    }

    public AgencyDto toDto(Agency agency) {
        AgencyDto dto = new AgencyDto();
        dto.setId(agency.getId());
        dto.setVerificationStatus(agency.getLicenseValidity()!=null && agency.getLicenseValidity().isBefore(java.time.LocalDate.now()) ? "EXPIRED" : agency.getVerificationStatus());
        dto.setOwnerUserId(agency.getOwnerUserId());
        dto.setName(agency.getName());
        dto.setContactInfo(agency.getContactInfo());
        if (agency.getLocation() != null) {
            dto.setLongitude(agency.getLocation().getX());
            dto.setLatitude(agency.getLocation().getY());
        }
        dto.setLicenseNumber(agency.getLicenseNumber());
        dto.setLicenseValidity(agency.getLicenseValidity());
        dto.setLicensingAuthority(agency.getLicensingAuthority());
        dto.setAddress(agency.getAddress());
        return dto;
    }
}
