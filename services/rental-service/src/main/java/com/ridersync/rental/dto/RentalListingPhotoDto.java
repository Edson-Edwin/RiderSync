package com.ridersync.rental.dto;

import java.time.ZonedDateTime;
import java.util.UUID;

public class RentalListingPhotoDto {
    private UUID id;
    private UUID listingId;
    private String mediaUrl;
    private Integer displayOrder;
    private ZonedDateTime createdAt;

    public RentalListingPhotoDto() {}

    public RentalListingPhotoDto(UUID id, UUID listingId, String mediaUrl, Integer displayOrder, ZonedDateTime createdAt) {
        this.id = id;
        this.listingId = listingId;
        this.mediaUrl = mediaUrl;
        this.displayOrder = displayOrder;
        this.createdAt = createdAt;
    }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getListingId() { return listingId; }
    public void setListingId(UUID listingId) { this.listingId = listingId; }

    public String getMediaUrl() { return mediaUrl; }
    public void setMediaUrl(String mediaUrl) { this.mediaUrl = mediaUrl; }

    public Integer getDisplayOrder() { return displayOrder; }
    public void setDisplayOrder(Integer displayOrder) { this.displayOrder = displayOrder; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }
}
