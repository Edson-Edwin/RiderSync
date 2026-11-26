package com.ridersync.rental.service;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.*;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.repository.RentalOwnerRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class RentalOwnerService {

    private final RentalOwnerRepository rentalOwnerRepository;
    private final RentalListingRepository rentalListingRepository;
    private final BookingRepository bookingRepository;
    private final AgencyRepository agencyRepository;

    public RentalOwnerService(
            RentalOwnerRepository rentalOwnerRepository,
            RentalListingRepository rentalListingRepository,
            BookingRepository bookingRepository,
            AgencyRepository agencyRepository) {
        this.rentalOwnerRepository = rentalOwnerRepository;
        this.rentalListingRepository = rentalListingRepository;
        this.bookingRepository = bookingRepository;
        this.agencyRepository = agencyRepository;
    }

    @Transactional(readOnly = true)
    public RentalOwnerDto getOwnerStatus(UUID userId) {
        Optional<RentalOwner> ownerOpt = rentalOwnerRepository.findById(userId);
        boolean hasAgency = agencyRepository.findByOwnerUserId(userId).isPresent();

        RentalOwnerDto dto = new RentalOwnerDto();
        dto.setUserId(userId);

        if (ownerOpt.isPresent()) {
            RentalOwner owner = ownerOpt.get();
            dto.setBusinessName(owner.getBusinessName());
            dto.setPhone(owner.getPhone());
            dto.setEmail(owner.getEmail());
            dto.setBio(owner.getBio());
            dto.setStatus(owner.getStatus());
            dto.setIsVerified(owner.getIsVerified());
            dto.setCreatedAt(owner.getCreatedAt());
            dto.setOwner(hasAgency);
        } else if (hasAgency) {
            // User already has an agency, treat them as owner
            dto.setStatus("ACTIVE");
            dto.setIsVerified(true);
            dto.setOwner(true);
        } else {
            dto.setOwner(false);
            dto.setStatus("NONE");
        }

        return dto;
    }

    @Transactional
    public RentalOwnerDto onboard(UUID userId, RentalOwnerOnboardRequest request) {
        RentalOwner owner = rentalOwnerRepository.findById(userId)
                .orElse(new RentalOwner(userId, request.getBusinessName(), request.getPhone(), request.getEmail(), request.getBio()));

        owner.setBusinessName(request.getBusinessName());
        if (request.getPhone() != null) owner.setPhone(request.getPhone());
        if (request.getEmail() != null) owner.setEmail(request.getEmail());
        if (request.getBio() != null) owner.setBio(request.getBio());
        owner.setStatus("ACTIVE");
        owner.setIsVerified(true);

        owner = rentalOwnerRepository.save(owner);

        RentalOwnerDto dto = new RentalOwnerDto();
        dto.setUserId(owner.getUserId());
        dto.setBusinessName(owner.getBusinessName());
        dto.setPhone(owner.getPhone());
        dto.setEmail(owner.getEmail());
        dto.setBio(owner.getBio());
        dto.setStatus(owner.getStatus());
        dto.setIsVerified(owner.getIsVerified());
        dto.setCreatedAt(owner.getCreatedAt());
        dto.setOwner(agencyRepository.findByOwnerUserId(userId).isPresent());
        return dto;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RentalOwnerDashboardDto getDashboard(UUID userId) {
        RentalOwnerDashboardDto dashboard = new RentalOwnerDashboardDto();
        RentalOwnerDashboardDto.OverviewStats stats = dashboard.getOverview();

        // 1. Overall stats
        List<RentalListing> ownerListings = rentalListingRepository.findByOwnerUserId(userId);
        var totals = bookingRepository.summarizeOwner(userId);
        long totalBikes = totals.getFleetUnits();
        long activeListings = ownerListings.stream().filter(l -> l.getStatus() == ListingStatus.ACTIVE).count();
        long pendingBookings = totals.getPending();
        long confirmedBookings = totals.getConfirmed();
        long activeRentals = totals.getActive();
        long completedRentals = totals.getCompleted();
        dashboard.setFinancialSummary(new OwnerFinancialSummary(totals.getBookedValue(), totals.getOutstandingAmount(), totals.getUnknownCurrencyBookings()));

        stats.setTotalBikes(totalBikes);
        stats.setActiveListings(activeListings);
        stats.setPendingBookings(pendingBookings);
        stats.setConfirmedBookings(confirmedBookings);
        stats.setActiveRentals(activeRentals);
        stats.setCompletedRentals(completedRentals);
        stats.setUnpaidAmount(totals.getOutstandingAmount());

        double utilization = totalBikes > 0 ? ((double) totals.getActiveUnits() / (double) totalBikes) * 100.0 : 0.0;
        stats.setUtilizationRate(Math.round(utilization * 10.0) / 10.0);

        // 2. Upcoming Bookings (Pending + Confirmed)
        List<Booking> upcomingBookings = bookingRepository.upcomingPickups(userId);
        List<BookingOwnerDto> upcoming = upcomingBookings.stream()
                .map(this::toBookingOwnerDto)
                .collect(Collectors.toList());
        dashboard.setUpcomingBookings(upcoming);

        // 3. Active Rentals
        List<BookingOwnerDto> active = bookingRepository.findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(userId, List.of(BookingStatus.ACTIVE)).stream()
                .map(this::toBookingOwnerDto)
                .collect(Collectors.toList());
        dashboard.setActiveRentals(active);

        // 4. Bike Performance
        List<Object[]> performanceRows = bookingRepository.findPerformancePerListingByOwner(userId);
        Map<UUID, Object[]> perfMap = new HashMap<>();
        for (Object[] row : performanceRows) {
            perfMap.put((UUID) row[0], row);
        }

        List<RentalOwnerDashboardDto.BikePerformance> bikePerfs = new ArrayList<>();
        for (RentalListing listing : ownerListings) {
            RentalOwnerDashboardDto.BikePerformance bp = new RentalOwnerDashboardDto.BikePerformance();
            bp.setListingId(listing.getId());
            bp.setBikeTitle(listing.getBikeTitle() != null ? listing.getBikeTitle() : "Motorcycle " + listing.getId().toString().substring(0, 6));
            bp.setStatus(listing.getStatus().name());

            Object[] perf = perfMap.get(listing.getId());
            if (perf != null) {
                bp.setBookingsCount(((Number) perf[1]).longValue());
                bp.setBookedValue((BigDecimal) perf[2]);
            } else {
                bp.setBookingsCount(0);
                bp.setBookedValue(BigDecimal.ZERO);
            }
            bikePerfs.add(bp);
        }
        dashboard.setBikePerformance(bikePerfs);

        // 5. Actionable Alerts
        List<RentalOwnerDashboardDto.DashboardAlert> alerts = new ArrayList<>();
        if (pendingBookings > 0) {
            alerts.add(new RentalOwnerDashboardDto.DashboardAlert(
                    "URGENT",
                    "You have " + pendingBookings + " pending booking request(s) awaiting your confirmation.",
                    "/rental-owner/bookings?status=PENDING"
            ));
        }
        long inactiveCount = ownerListings.size() - activeListings;
        if (inactiveCount > 0) {
            alerts.add(new RentalOwnerDashboardAlert(
                    "WARNING",
                    inactiveCount + " of your bike listings are currently inactive and hidden from riders.",
                    "/rental-owner/bikes"
            ));
        }
        long missingPhotos = ownerListings.stream()
                .filter(l -> l.getPrimaryImageUrl() == null || l.getPrimaryImageUrl().isBlank())
                .count();
        if (missingPhotos > 0) {
            alerts.add(new RentalOwnerDashboardAlert(
                    "INFO",
                    missingPhotos + " bike(s) have no photos uploaded yet. Adding photos increases bookings by 3x.",
                    "/rental-owner/bikes"
            ));
        }
        dashboard.setAlerts(alerts);

        return dashboard;
    }

    @Transactional(readOnly = true)
    public List<BookingOwnerDto> getOwnerBookings(UUID userId, BookingStatus status, UUID listingId) {
        return getOwnerBookings(userId,status,listingId,0,50);
    }

    private org.springframework.data.domain.PageRequest page(int page,int size,String after) {
        if(page<0 || size<1 || size>200 || after!=null && page!=0) throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,"Page must be nonnegative and size between 1 and 200.");
        return org.springframework.data.domain.PageRequest.of(page,size);
    }

    @Transactional(readOnly=true)
    public List<BookingOwnerDto> getOwnerBookings(UUID userId,BookingStatus status,UUID listingId,int page,int size) {
        return getOwnerBookings(userId,status,listingId,page,size,null);
    }

    @Transactional(readOnly=true)
    public List<BookingOwnerDto> getOwnerBookings(UUID userId,BookingStatus status,UUID listingId,int page,int size,String after) {
        var cursor=BookingCursor.parse(after);
        var bookings=bookingRepository.ownerPage(userId,status,listingId,after!=null,cursor.createdAt()!=null,
                cursor.createdAt(),cursor.id(),page(page,size,after));
        return bookings.stream().map(this::toBookingOwnerDto).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<OwnerCalendarDto> getOwnerCalendar(UUID userId,int page,int size,String after) {
        var cursor=BookingCursor.parse(after);
        List<Booking> bookings = bookingRepository.calendarPage(userId,after!=null,cursor.createdAt()!=null,
                cursor.createdAt(),cursor.id(),page(page,size,after));
        return bookings.stream()
                .map(b -> {
                    var row=new OwnerCalendarDto(
                        b.getId(),
                        b.getListing().getId(),
                        b.getBikeTitle(),
                        b.getRenterUserId(),
                        b.getRenterName(),
                        b.getRentalPeriod() != null ? b.getRentalPeriod().lower() : null,
                        b.getRentalPeriod() != null ? b.getRentalPeriod().upper() : null,
                        b.getStatus());
                    row.setCursor(BookingCursor.encode(b.getCreatedAt(),b.getId()));
                    return row;
                })
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public RentalOwnerAnalyticsDto getOwnerAnalytics(UUID userId) {
        RentalOwnerAnalyticsDto analytics = new RentalOwnerAnalyticsDto();
        var totals = bookingRepository.summarizeOwner(userId);
        analytics.setFinancialSummary(new OwnerFinancialSummary(totals.getBookedValue(), totals.getOutstandingAmount(), totals.getUnknownCurrencyBookings()));
        long totalBookings = totals.getTotalBookings();

        analytics.setTotalBookings(totalBookings);

        // Status breakdown
        Map<String, Long> statusMap = new HashMap<>();
        for (BookingStatus bs : BookingStatus.values()) {
            long c = switch (bs) {
                case PENDING -> totals.getPending(); case CONFIRMED -> totals.getConfirmed();
                case ACTIVE -> totals.getActive(); case COMPLETED -> totals.getCompleted();
                case CANCELLED -> totals.getCancelled(); case EXPIRED -> totals.getExpired();
            };
            if (c > 0) {
                statusMap.put(bs.name(), c);
            }
        }
        analytics.setBookingsByStatus(statusMap);

        // Calculate utilization rate
        long totalBikes = totals.getFleetUnits();
        double util = totalBikes > 0 ? ((double) totals.getActiveUnits() / (double) totalBikes) * 100.0 : 0.0;
        analytics.setOverallUtilization(Math.round(util * 10.0) / 10.0);

        return analytics;
    }

    private BookingOwnerDto toBookingOwnerDto(Booking b) {
        BookingOwnerDto dto = new BookingOwnerDto();
        dto.setId(b.getId());
        dto.setListingId(b.getListing().getId());
        dto.setBikeTitle(b.getBikeTitle());
        dto.setRenterName(b.getRenterName());
        dto.setPrimaryImageUrl(b.getListing().getPrimaryImageUrl());
        dto.setRenterUserId(b.getRenterUserId());
        if (b.getRentalPeriod() != null) {
            dto.setStartTime(b.pickupAtVenue());
            dto.setEndTime(b.returnAtVenue());
            dto.setPickupTimeZone(b.getPickupTimeZone());
        }
        dto.setStatus(b.getStatus());
        dto.setPaymentStatus(b.getPaymentStatus());
        dto.setPricingUnit(b.getPricingUnit());
        dto.setUnitPrice(b.getUnitPrice());
        dto.setTotalAmount(b.getTotalAmount());
        dto.setCurrency(b.getCurrency());
        dto.setCreatedAt(b.getCreatedAt());
        return dto;
    }

    // Static nested class helper for alert creation
    private static class RentalOwnerDashboardAlert extends RentalOwnerDashboardDto.DashboardAlert {
        public RentalOwnerDashboardAlert(String type, String message, String actionUrl) {
            super(type, message, actionUrl);
        }
    }
}
