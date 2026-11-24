package com.ridersync.rental.service;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.dto.RentalListingPhotoDto;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.OutboxEventRepository;
import com.ridersync.rental.repository.RentalListingPhotoRepository;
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
    private final RentalListingPhotoRepository rentalListingPhotoRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final PickupScheduleService pickupSchedules;
    private final GeometryFactory geometryFactory = new GeometryFactory();

    public RentalListingService(
            RentalListingRepository rentalListingRepository,
            AgencyRepository agencyRepository,
            RentalListingPhotoRepository rentalListingPhotoRepository,
            OutboxEventRepository outboxEventRepository, PickupScheduleService pickupSchedules) {
        this.rentalListingRepository = rentalListingRepository;
        this.agencyRepository = agencyRepository;
        this.rentalListingPhotoRepository = rentalListingPhotoRepository;
        this.outboxEventRepository = outboxEventRepository;
        this.pickupSchedules = pickupSchedules;
    }

    @Transactional
    public RentalListingDto createListing(RentalListingDto dto, UUID ownerUserId) {
        RentalListing listing = new RentalListing();
        // Manual fleet entries have no Garage motorcycle. Give each its own inventory identity.
        UUID motorcycle = dto.getMotorcycleId();
        listing.setMotorcycleId(motorcycle == null || motorcycle.equals(new UUID(0, 0)) ? UUID.randomUUID() : motorcycle);
        listing.setOwnerUserId(ownerUserId);
        listing.setListingType(ListingType.AGENCY);
        listing.setStatus(dto.getStatus() != null ? dto.getStatus() : ListingStatus.ACTIVE);

        if (dto.getAgencyId() == null) {
            throw new ListingFieldException("agencyId", "Choose your rental agency.");
        }
        Agency agency = agencyRepository.findById(dto.getAgencyId())
                .orElseThrow(() -> new ListingFieldException("agencyId", "Choose an existing rental agency."));
        if (!agency.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this agency");
        }
        listing.setAgency(agency);

        listing.setBikeTitle(dto.getBikeTitle() == null ? null : dto.getBikeTitle().strip());
        applyListingDetails(listing, dto);
        listing.setBikeTitle(deriveBikeTitle(listing, listing.getBikeTitle()));
        listing.setPrimaryImageUrl(dto.getPrimaryImageUrl());
        listing.setDescription(dto.getDescription());

        listing = rentalListingRepository.save(listing);

        // Save initial photos if provided
        if (dto.getPhotos() != null && !dto.getPhotos().isEmpty()) {
            for (int i = 0; i < dto.getPhotos().size(); i++) {
                RentalListingPhotoDto pDto = dto.getPhotos().get(i);
                RentalListingPhoto photo = new RentalListingPhoto();
                photo.setListing(listing);
                photo.setMediaUrl(pDto.getMediaUrl());
                photo.setDisplayOrder(pDto.getDisplayOrder() != null ? pDto.getDisplayOrder() : i);
                rentalListingPhotoRepository.save(photo);
                if (listing.getPrimaryImageUrl() == null && i == 0) {
                    listing.setPrimaryImageUrl(pDto.getMediaUrl());
                }
            }
        }

        saveOutboxEvent("listing", listing.getId().toString(), "LISTING_CREATED",
                "{\"listingId\":\"" + listing.getId() + "\",\"ownerUserId\":\"" + ownerUserId + "\"}");

        return toDto(listing, ownerUserId);
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public RentalListingDto getListingById(UUID id, UUID viewer) {
        var listing = readableListing(id, viewer);
        var response = toDto(listing, viewer);
        response.setPickupSchedule(pickupSchedules.forListing(id, listing.getOwnerUserId()));
        return response;
    }

    private RentalListing readableListing(UUID id, UUID viewer) {
        return rentalListingRepository.findById(id)
                .filter(l -> l.getStatus() == ListingStatus.ACTIVE || l.getOwnerUserId().equals(viewer))
                .filter(l -> l.getAgency() == null || l.getAgency().getDeletedAt() == null)
                .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Listing not found"));
    }

    @Transactional(readOnly = true)
    public List<RentalListingDto> findNearbyActiveListings(double lon, double lat, double radiusMeters) {
        return findActivePage(lon,lat,radiusMeters,0,50,"ALL","distance");
    }

    @Transactional(readOnly = true)
    public List<RentalListingDto> findAllActiveSortedByDistance(double lon, double lat) {
        return findActivePage(lon,lat,0,0,50,"ALL","distance");
    }

    @Transactional(readOnly = true)
    public List<RentalListingDto> findActivePage(double lon, double lat, double radius, int page, int limit, String pricing, String sort) {
        validateSearch(lon,lat,radius,page,limit,pricing,sort);
        return toListDtos(rentalListingRepository.findActivePage(lon,lat,radius,pricing,sort,limit,page*limit), null);
    }

    static void validateSearch(double lon,double lat,double radius,int page,int limit,String pricing,String sort) {
        if (!Double.isFinite(lon) || !Double.isFinite(lat) || Math.abs(lon)>180 || Math.abs(lat)>90 || !Double.isFinite(radius) || radius<0 || radius>500000 || page<0 || page>100000 || limit<1 || limit>100 || !List.of("ALL","HOURLY","DAILY","MONTHLY").contains(pricing) || !List.of("distance","price_asc","price_desc","type_agency").contains(sort)) {
            throw new IllegalArgumentException("Invalid location, pagination or filters");
        }
    }

    java.util.Map<UUID,RentalListingDto> publicListings(List<UUID> ids) {
        if (ids.isEmpty()) return java.util.Map.of();
        return toListDtos(rentalListingRepository.findAllById(ids),null).stream()
                .collect(Collectors.toMap(RentalListingDto::getId,dto->dto));
    }

    @Transactional(readOnly = true)
    public List<RentalListingDto> findActiveForAgency(UUID agencyId, int page, int limit) {
        if (page < 0 || page > 100000 || limit < 1 || limit > 100) throw new IllegalArgumentException("Invalid pagination");
        if (!agencyRepository.existsById(agencyId)) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND, "Agency not found");
        return toListDtos(rentalListingRepository.findByAgencyIdAndStatusOrderByCreatedAtDescIdDesc(agencyId, ListingStatus.ACTIVE, org.springframework.data.domain.PageRequest.of(page, limit)), null);
    }

    @Transactional(readOnly = true)
    public java.util.Map<String,Object> findActivePageWithTotal(double lon, double lat, double radius, int page, int limit, String pricing, String sort) {
        var data = findActivePage(lon, lat, radius, page, limit, pricing, sort);
        long total = rentalListingRepository.countActive(lon, lat, radius, pricing);
        return java.util.Map.of("data", data, "total", total, "total_pages", (total + limit - 1) / limit);
    }

    @Transactional(readOnly = true)
    public java.util.Map<String,Object> findAgencyPageWithTotal(UUID agencyId, int page, int limit) {
        var data = findActiveForAgency(agencyId, page, limit);
        long total = rentalListingRepository.countByAgencyIdAndStatus(agencyId, ListingStatus.ACTIVE);
        return java.util.Map.of("data", data, "total", total, "total_pages", (total + limit - 1) / limit);
    }

    private List<RentalListingDto> toListDtos(List<RentalListing> listings, UUID viewer) {
        if (listings.isEmpty()) return List.of();
        List<UUID> ids=listings.stream().map(RentalListing::getId).collect(Collectors.toList());
        java.util.Map<UUID,List<RentalListingPhotoDto>> photos=new java.util.HashMap<>();
        for (RentalListingPhoto photo:rentalListingPhotoRepository.findByListingIdInOrderByDisplayOrderAsc(ids)) {
            UUID id=photo.getListing().getId();
            photos.computeIfAbsent(id,key -> new java.util.ArrayList<>()).add(new RentalListingPhotoDto(photo.getId(),id,photo.getMediaUrl(),photo.getDisplayOrder(),photo.getCreatedAt()));
        }
        List<UUID> agencies=listings.stream().filter(l -> l.getAgency()!=null).map(l -> l.getAgency().getId()).distinct().collect(Collectors.toList());
        java.util.Map<UUID,String> names=agencyRepository.findAllById(agencies).stream().collect(Collectors.toMap(Agency::getId,Agency::getName));
        return listings.stream().map(l -> toDto(l,photos.getOrDefault(l.getId(),List.of()),names,viewer)).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<RentalListingDto> getMyListings(UUID ownerUserId) {
        return toListDtos(rentalListingRepository.findByOwnerUserId(ownerUserId), ownerUserId);
    }

    @Transactional
    public RentalListingDto updateListing(UUID id, UUID ownerUserId, RentalListingDto dto) {
        RentalListing listing = rentalListingRepository.findForUpdate(id)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        String oldDerivedTitle = deriveBikeTitle(listing, null);
        if (dto.getStatus() != null) listing.setStatus(dto.getStatus());
        if (dto.getBikeTitle() != null) listing.setBikeTitle(dto.getBikeTitle().strip());
        applyListingDetails(listing, dto);
        if (listing.getBikeTitle() == null || listing.getBikeTitle().isBlank()
                || (dto.getBikeTitle() == null && oldDerivedTitle.equals(listing.getBikeTitle()))) {
            listing.setBikeTitle(deriveBikeTitle(listing, null));
        }
        if (dto.supplied("description")) listing.setDescription(dto.getDescription());
        if (dto.getPrimaryImageUrl() != null) listing.setPrimaryImageUrl(dto.getPrimaryImageUrl());

        listing = rentalListingRepository.save(listing);

        saveOutboxEvent("listing", listing.getId().toString(), "LISTING_UPDATED",
                "{\"listingId\":\"" + listing.getId() + "\",\"ownerUserId\":\"" + ownerUserId + "\"}");

        return toDto(listing, ownerUserId);
    }

    @Transactional
    public void updateListingStatus(UUID id, UUID ownerUserId, ListingStatus status) {
        RentalListing listing = rentalListingRepository.findForUpdate(id)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        listing.setStatus(status);
        if (status == ListingStatus.ACTIVE) ListingPublication.validate(listing);
        rentalListingRepository.save(listing);

        saveOutboxEvent("listing", listing.getId().toString(), "LISTING_STATUS_CHANGED",
                "{\"listingId\":\"" + listing.getId() + "\",\"status\":\"" + status + "\"}");
    }

    @Transactional
    public void deleteListing(UUID id, UUID ownerUserId) {
        RentalListing listing = rentalListingRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        rentalListingRepository.delete(listing);

        saveOutboxEvent("listing", id.toString(), "LISTING_DELETED",
                "{\"listingId\":\"" + id + "\",\"ownerUserId\":\"" + ownerUserId + "\"}");
    }

    // ─── Photo Management ─────────────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public List<RentalListingPhotoDto> getPhotos(UUID listingId, UUID viewer) {
        readableListing(listingId, viewer);
        return photosForListing(listingId);
    }

    private List<RentalListingPhotoDto> photosForListing(UUID listingId) {
        return rentalListingPhotoRepository.findByListingIdOrderByDisplayOrderAsc(listingId)
                .stream().map(p -> new RentalListingPhotoDto(p.getId(), listingId, p.getMediaUrl(), p.getDisplayOrder(), p.getCreatedAt()))
                .collect(Collectors.toList());
    }

    @Transactional
    public RentalListingPhotoDto addPhoto(UUID listingId, UUID ownerUserId, String mediaUrl, Integer displayOrder) {
        RentalListing listing = rentalListingRepository.findById(listingId)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        if (mediaUrl == null || mediaUrl.trim().isEmpty()) {
            throw new IllegalArgumentException("Photo mediaUrl cannot be empty");
        }

        int order = displayOrder != null ? displayOrder : (int) rentalListingPhotoRepository.count();

        RentalListingPhoto photo = new RentalListingPhoto();
        photo.setListing(listing);
        photo.setMediaUrl(mediaUrl.trim());
        photo.setDisplayOrder(order);

        photo = rentalListingPhotoRepository.save(photo);

        if (listing.getPrimaryImageUrl() == null || listing.getPrimaryImageUrl().isBlank()) {
            listing.setPrimaryImageUrl(photo.getMediaUrl());
            rentalListingRepository.save(listing);
        }

        return new RentalListingPhotoDto(photo.getId(), listingId, photo.getMediaUrl(), photo.getDisplayOrder(), photo.getCreatedAt());
    }

    @Transactional
    public void deletePhoto(UUID listingId, UUID photoId, UUID ownerUserId) {
        RentalListing listing = rentalListingRepository.findById(listingId)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        RentalListingPhoto photo = rentalListingPhotoRepository.findById(photoId)
                .orElseThrow(() -> new IllegalArgumentException("Photo not found"));

        if (!photo.getListing().getId().equals(listingId)) {
            throw new IllegalArgumentException("Photo does not belong to this listing");
        }

        rentalListingPhotoRepository.delete(photo);

        // Update primary image if the deleted photo was primary
        if (photo.getMediaUrl().equals(listing.getPrimaryImageUrl())) {
            List<RentalListingPhoto> remaining = rentalListingPhotoRepository.findByListingIdOrderByDisplayOrderAsc(listingId);
            listing.setPrimaryImageUrl(remaining.isEmpty() ? null : remaining.get(0).getMediaUrl());
            rentalListingRepository.save(listing);
        }
    }

    @Transactional
    public void reorderPhotos(UUID listingId, UUID ownerUserId, List<UUID> photoIds) {
        RentalListing listing = rentalListingRepository.findById(listingId)
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (!listing.getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("User does not own this listing");
        }

        for (int i = 0; i < photoIds.size(); i++) {
            UUID photoId = photoIds.get(i);
            RentalListingPhoto photo = rentalListingPhotoRepository.findById(photoId).orElse(null);
            if (photo != null && photo.getListing().getId().equals(listingId)) {
                photo.setDisplayOrder(i);
                rentalListingPhotoRepository.save(photo);
                if (i == 0) {
                    listing.setPrimaryImageUrl(photo.getMediaUrl());
                }
            }
        }
        rentalListingRepository.save(listing);
    }

    // ─── Helpers ──────────────────────────────────────────────────────────────────

    private String optionalText(String field, String value, int limit) {
        if (value == null || value.isBlank()) return null;
        String text = value.strip();
        if (text.codePointCount(0, text.length()) > limit || text.indexOf(0) >= 0) {
            throw new ListingFieldException(field, "Use plain text up to " + limit + " characters.");
        }
        return text;
    }

    private void applyListingDetails(RentalListing bike, RentalListingDto dto) {
        if (dto.supplied("pickupAddress")) bike.setPickupAddress(optionalText("pickupAddress", dto.getPickupAddress(), 1000));
        if (dto.supplied("pickupContact")) bike.setPickupContact(optionalText("pickupContact", dto.getPickupContact(), 1000));
        if (dto.supplied("pickupInstructions")) bike.setPickupInstructions(optionalText("pickupInstructions", dto.getPickupInstructions(), 2000));
        if (dto.supplied("includedMileage")) bike.setIncludedMileage(optionalText("includedMileage", dto.getIncludedMileage(), 500));
        if (dto.supplied("fuelPolicy")) bike.setFuelPolicy(optionalText("fuelPolicy", dto.getFuelPolicy(), 500));
        if (dto.supplied("pickupHours")) bike.setPickupHours(optionalText("pickupHours", dto.getPickupHours(), 500));
        if (dto.supplied("rentalTerms")) bike.setRentalTerms(optionalText("rentalTerms", dto.getRentalTerms(), 4000));
        if (dto.supplied("make")) bike.setMake(dto.getMake());
        if (dto.supplied("model")) bike.setModel(dto.getModel());
        if (dto.supplied("year")) bike.setYear(dto.getYear());
        if (dto.supplied("displacementCc")) bike.setDisplacementCc(dto.getDisplacementCc());
        if (dto.supplied("hourlyPrice")) bike.setHourlyPrice(dto.getHourlyPrice());
        if (dto.supplied("dailyPrice")) bike.setDailyPrice(dto.getDailyPrice());
        if (dto.supplied("monthlyPrice")) bike.setMonthlyPrice(dto.getMonthlyPrice());
        if (dto.isDocumentsReviewed()) {
            // Legacy clients may echo all four values when saving unrelated edits.
            // Only a deliberate review of the complete set resolves the audit.
            for (String field : RentalListingDto.DOCUMENT_FIELDS) {
                if (!dto.supplied(field)) {
                    throw new ListingFieldException(field, "Supply the current declaration for each document to finish the review.");
                }
            }
            bike.setDocumentReviewRequired(false);
        }
        if (dto.supplied("hasRc")) bike.setHasRc(dto.isHasRc());
        if (dto.supplied("hasPermit")) bike.setHasPermit(dto.isHasPermit());
        if (dto.supplied("hasInsurance")) bike.setHasInsurance(dto.isHasInsurance());
        if (dto.supplied("hasPuc")) bike.setHasPuc(dto.isHasPuc());
        if (dto.supplied("hasRentalPermission")) bike.setHasRentalPermission(dto.isHasRentalPermission());

        if (dto.supplied("latitude") || dto.supplied("longitude")) {
            Double lat = dto.getLatitude(), lon = dto.getLongitude();
            if (dto.supplied("latitude") && dto.supplied("longitude") && lat == null && lon == null) {
                bike.setLocation(null);
            } else {
                if (lat == null || !Double.isFinite(lat) || Math.abs(lat) > 90) {
                    throw new ListingFieldException("latitude", "Supply a pickup latitude between −90 and 90 together with longitude.");
                }
                if (lon == null || !Double.isFinite(lon) || Math.abs(lon) > 180) {
                    throw new ListingFieldException("longitude", "Supply a pickup longitude between −180 and 180 together with latitude.");
                }
                var point = geometryFactory.createPoint(new Coordinate(lon, lat));
                point.setSRID(4326);
                bike.setLocation(point);
            }
        }
        // A document-only review also needs to work for legacy inventory
        // withdrawn by V10, which can still contain an invalid old rate.
        if (bike.getId() != null && bike.getStatus() == ListingStatus.INACTIVE && dto.reviewsOnlyDocuments()) return;
        ListingPublication.validate(bike);
    }

    private String deriveBikeTitle(RentalListing bike, String title) {
        if (title != null && !title.isBlank()) return title.strip();
        StringBuilder sb = new StringBuilder();
        if (bike.getMake() != null) sb.append(bike.getMake()).append(" ");
        if (bike.getModel() != null) sb.append(bike.getModel()).append(" ");
        if (bike.getYear() != null) sb.append("(").append(bike.getYear()).append(")");
        String derived = sb.toString().trim();
        return derived.isEmpty() ? "Motorcycle Listing" : derived;
    }

    private void saveOutboxEvent(String aggregateType, String aggregateId, String eventType, String payload) {
        OutboxEvent event = new OutboxEvent();
        event.setAggregateType(aggregateType);
        event.setAggregateId(aggregateId);
        event.setEventType(eventType);
        event.setPayload(payload);
        outboxEventRepository.save(event);
    }

    private RentalListingDto toDto(RentalListing listing, UUID viewer) {
        return toDto(listing, photosForListing(listing.getId()), null, viewer);
    }

    private RentalListingDto toDto(RentalListing listing, List<RentalListingPhotoDto> photos, java.util.Map<UUID,String> agencyNames, UUID viewer) {
        RentalListingDto dto = new RentalListingDto();
        dto.setId(listing.getId());
        dto.setMotorcycleId(listing.getMotorcycleId());
        dto.setOwnerUserId(listing.getOwnerUserId());
        if (listing.getAgency() != null) {
            dto.setAgencyId(listing.getAgency().getId());
            dto.setAgencyName(agencyNames == null ? listing.getAgency().getName() : agencyNames.get(listing.getAgency().getId()));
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
        dto.setHasRentalPermission(listing.isHasRentalPermission());
        if (viewer != null && viewer.equals(listing.getOwnerUserId())) {
            dto.setPickupAddress(listing.getPickupAddress());
            dto.setPickupContact(listing.getPickupContact());
            dto.setPickupInstructions(listing.getPickupInstructions());
            dto.setDocumentReviewRequired(listing.isDocumentReviewRequired());
        }
        dto.setHasRc(listing.isHasRc());
        dto.setHasPermit(listing.isHasPermit());
        dto.setHasInsurance(listing.isHasInsurance());
        dto.setHasPuc(listing.isHasPuc());

        // Snapshot fields
        dto.setMake(listing.getMake());
        dto.setModel(listing.getModel());
        dto.setYear(listing.getYear());
        dto.setDisplacementCc(listing.getDisplacementCc());
        dto.setBikeTitle(listing.getBikeTitle() != null ? listing.getBikeTitle() : "Motorcycle Listing");
        dto.setPrimaryImageUrl(listing.getPrimaryImageUrl());
        dto.setDescription(listing.getDescription());
        dto.setRentalTerms(listing.getRentalTerms());
        dto.setIncludedMileage(listing.getIncludedMileage());
        dto.setFuelPolicy(listing.getFuelPolicy());
        dto.setPickupHours(listing.getPickupHours());

        // Attach photos
        dto.setPhotos(photos);

        return dto;
    }
}
