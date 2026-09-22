package com.ridersync.rental.service;

import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.dto.AgencyDto;
import com.ridersync.rental.repository.AgencyRepository;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
public class AgencyService {
    private final AgencyRepository agencyRepository;
    private final GeometryFactory geometryFactory = new GeometryFactory();

    public AgencyService(AgencyRepository agencyRepository) {
        this.agencyRepository = agencyRepository;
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
        dto.setId(agency.getId());
        dto.setOwnerUserId(agency.getOwnerUserId());
        return dto;
    }
}
