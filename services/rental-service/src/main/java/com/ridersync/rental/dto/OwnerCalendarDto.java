package com.ridersync.rental.dto;

import com.ridersync.rental.domain.BookingStatus;

import java.time.ZonedDateTime;
import java.util.UUID;

public class OwnerCalendarDto {
    private UUID bookingId;
    private String cursor;
    public String getCursor() { return cursor; }
    public void setCursor(String cursor) { this.cursor=cursor; }
    private UUID listingId;
    private String bikeTitle;
    private UUID renterUserId;
    private String renterName;
    private ZonedDateTime startTime;
    private ZonedDateTime endTime;
    private BookingStatus status;

    public OwnerCalendarDto() {}

    public OwnerCalendarDto(UUID bookingId, UUID listingId, String bikeTitle, UUID renterUserId, String renterName, ZonedDateTime startTime, ZonedDateTime endTime, BookingStatus status) {
        this.bookingId = bookingId;
        this.listingId = listingId;
        this.bikeTitle = bikeTitle;
        this.renterUserId = renterUserId;
        this.renterName = renterName;
        this.startTime = startTime;
        this.endTime = endTime;
        this.status = status;
    }

    public UUID getBookingId() { return bookingId; }
    public void setBookingId(UUID bookingId) { this.bookingId = bookingId; }

    public UUID getListingId() { return listingId; }
    public void setListingId(UUID listingId) { this.listingId = listingId; }

    public String getBikeTitle() { return bikeTitle; }
    public void setBikeTitle(String bikeTitle) { this.bikeTitle = bikeTitle; }

    public String getRenterName() { return renterName; }

    public UUID getRenterUserId() { return renterUserId; }
    public void setRenterUserId(UUID renterUserId) { this.renterUserId = renterUserId; }

    public ZonedDateTime getStartTime() { return startTime; }
    public void setStartTime(ZonedDateTime startTime) { this.startTime = startTime; }

    public ZonedDateTime getEndTime() { return endTime; }
    public void setEndTime(ZonedDateTime endTime) { this.endTime = endTime; }

    public BookingStatus getStatus() { return status; }
    public void setStatus(BookingStatus status) { this.status = status; }
}
