package com.ridersync.rental.service;

import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.dto.AgencyDto;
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
public class AgencyService {
    private final AgencyRepository agencyRepository;
    private final RentalListingRepository rentalListingRepository;
    private final GeometryFactory geometryFactory = new GeometryFactory();

    public AgencyService(AgencyRepository agencyRepository, RentalListingRepository rentalListingRepository) {
        this.agencyRepository = agencyRepository;
        this.rentalListingRepository = rentalListingRepository;
    }

    @Transactional
    public AgencyDto createAgency(AgencyDto dto, UUID ownerUserId) {
        if (agencyRepository.findByOwnerUserId(ownerUserId).isPresent()) {
            throw new IllegalStateException("User already has an agency");
        }

        Agency agency = new Agency();
        agency.setOwnerUserId(ownerUserId);
        agency.setName(dto.getName());
        agency.setContactInfo(dto.getContactInfo());
        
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
        Agency agency = agencyRepository.findByOwnerUserId(ownerUserId)
                .orElseThrow(() -> new IllegalArgumentException("No agency found for user"));

        if (dto.getName() != null) agency.setName(dto.getName());
        if (dto.getContactInfo() != null) agency.setContactInfo(dto.getContactInfo());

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
        Agency agency = agencyRepository.findByOwnerUserId(ownerUserId)
                .orElseThrow(() -> new IllegalArgumentException("No agency found for user"));

        long listingCount = rentalListingRepository.countByOwnerUserId(ownerUserId);
        if (listingCount > 0) {
            throw new IllegalStateException("Cannot delete agency with active listings. Please delete your listings first.");
        }

        agencyRepository.delete(agency);
    }

    @Transactional(readOnly = true)
    public AgencyDto getAgencyById(UUID id) {
        Agency agency = agencyRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Agency not found"));
        return toDto(agency);
    }

    @Transactional(readOnly = true)
    public List<AgencyDto> findNearbyAgencies(double lon, double lat, double radiusMeters) {
        return agencyRepository.findNearbyAgencies(lon, lat, radiusMeters)
                .stream().map(this::toDto).collect(Collectors.toList());
    }

    public AgencyDto toDto(Agency agency) {
        AgencyDto dto = new AgencyDto();
        dto.setId(agency.getId());
        dto.setOwnerUserId(agency.getOwnerUserId());
        dto.setName(agency.getName());
        dto.setContactInfo(agency.getContactInfo());
        if (agency.getLocation() != null) {
            dto.setLongitude(agency.getLocation().getX());
            dto.setLatitude(agency.getLocation().getY());
        }
        return dto;
    }
}
