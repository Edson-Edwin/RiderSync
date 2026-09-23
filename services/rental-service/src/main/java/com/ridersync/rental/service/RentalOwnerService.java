package com.ridersync.rental.service;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.*;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.repository.RentalOwnerRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.ZonedDateTime;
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
        long listingCount = rentalListingRepository.countByOwnerUserId(userId);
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
            dto.setOwner(true);
        } else if (listingCount > 0 || hasAgency) {
            // User already has listings or an agency, treat them as owner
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
        dto.setOwner(true);
        return dto;
    }

    @Transactional(readOnly = true)
    public RentalOwnerDashboardDto getDashboard(UUID userId) {
        RentalOwnerDashboardDto dashboard = new RentalOwnerDashboardDto();
        RentalOwnerDashboardDto.OverviewStats stats = dashboard.getOverview();

        // 1. Overall stats
        long totalBikes = rentalListingRepository.countByOwnerUserId(userId);
        long activeListings = rentalListingRepository.countByOwnerUserIdAndStatus(userId, ListingStatus.ACTIVE);
        long pendingBookings = bookingRepository.countByListingOwnerUserIdAndStatus(userId, BookingStatus.PENDING);
        long confirmedBookings = bookingRepository.countByListingOwnerUserIdAndStatus(userId, BookingStatus.CONFIRMED);
        long activeRentals = bookingRepository.countByListingOwnerUserIdAndStatus(userId, BookingStatus.ACTIVE);
        long completedRentals = bookingRepository.countByListingOwnerUserIdAndStatus(userId, BookingStatus.COMPLETED);

        BigDecimal totalRevenue = bookingRepository.sumTotalRevenueByOwner(userId);
        BigDecimal unpaidAmount = bookingRepository.sumUnpaidAmountByOwner(userId);

        stats.setTotalBikes(totalBikes);
        stats.setActiveListings(activeListings);
        stats.setPendingBookings(pendingBookings);
        stats.setConfirmedBookings(confirmedBookings);
        stats.setActiveRentals(activeRentals);
        stats.setCompletedRentals(completedRentals);
        stats.setTotalRevenue(totalRevenue != null ? totalRevenue : BigDecimal.ZERO);
        stats.setUnpaidAmount(unpaidAmount != null ? unpaidAmount : BigDecimal.ZERO);

        double utilization = totalBikes > 0 ? ((double) activeRentals / (double) totalBikes) * 100.0 : 0.0;
        stats.setUtilizationRate(Math.round(utilization * 10.0) / 10.0);

        // 2. Upcoming Bookings (Pending + Confirmed)
        List<Booking> allOwnerBookings = bookingRepository.findByListingOwnerUserIdOrderByCreatedAtDesc(userId);
        List<BookingOwnerDto> upcoming = allOwnerBookings.stream()
                .filter(b -> b.getStatus() == BookingStatus.PENDING || b.getStatus() == BookingStatus.CONFIRMED)
                .limit(5)
                .map(this::toBookingOwnerDto)
                .collect(Collectors.toList());
        dashboard.setUpcomingBookings(upcoming);

        // 3. Active Rentals
        List<BookingOwnerDto> active = allOwnerBookings.stream()
                .filter(b -> b.getStatus() == BookingStatus.ACTIVE)
                .limit(5)
                .map(this::toBookingOwnerDto)
                .collect(Collectors.toList());
        dashboard.setActiveRentals(active);

        // 4. Bike Performance
        List<RentalListing> ownerListings = rentalListingRepository.findByOwnerUserId(userId);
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
                bp.setRevenue((BigDecimal) perf[2]);
            } else {
                bp.setBookingsCount(0);
                bp.setRevenue(BigDecimal.ZERO);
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
        long inactiveCount = totalBikes - activeListings;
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
        List<Booking> bookings;
        if (status != null) {
            bookings = bookingRepository.findByListingOwnerUserIdAndStatusOrderByCreatedAtDesc(userId, status);
        } else if (listingId != null) {
            bookings = bookingRepository.findByListingOwnerUserIdAndListingIdOrderByCreatedAtDesc(userId, listingId);
        } else {
            bookings = bookingRepository.findByListingOwnerUserIdOrderByCreatedAtDesc(userId);
        }
        return bookings.stream().map(this::toBookingOwnerDto).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public List<OwnerCalendarDto> getOwnerCalendar(UUID userId) {
        List<Booking> bookings = bookingRepository.findByListingOwnerUserIdOrderByCreatedAtDesc(userId);
        return bookings.stream()
                .filter(b -> b.getStatus() != BookingStatus.CANCELLED && b.getStatus() != BookingStatus.EXPIRED)
                .map(b -> new OwnerCalendarDto(
                        b.getId(),
                        b.getListing().getId(),
                        b.getListing().getBikeTitle(),
                        b.getRenterUserId(),
                        b.getRentalPeriod() != null ? b.getRentalPeriod().lower() : null,
                        b.getRentalPeriod() != null ? b.getRentalPeriod().upper() : null,
                        b.getStatus()
                ))
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public RentalOwnerAnalyticsDto getOwnerAnalytics(UUID userId) {
        RentalOwnerAnalyticsDto analytics = new RentalOwnerAnalyticsDto();
        BigDecimal totalRevenue = bookingRepository.sumTotalRevenueByOwner(userId);
        BigDecimal paidRevenue = bookingRepository.sumPaidRevenueByOwner(userId);
        BigDecimal unpaidRevenue = bookingRepository.sumUnpaidAmountByOwner(userId);
        long totalBookings = bookingRepository.countByListingOwnerUserId(userId);

        analytics.setTotalRevenue(totalRevenue != null ? totalRevenue : BigDecimal.ZERO);
        analytics.setPaidRevenue(paidRevenue != null ? paidRevenue : BigDecimal.ZERO);
        analytics.setPendingRevenue(unpaidRevenue != null ? unpaidRevenue : BigDecimal.ZERO);
        analytics.setTotalBookings(totalBookings);

        // Status breakdown
        Map<String, Long> statusMap = new HashMap<>();
        for (BookingStatus bs : BookingStatus.values()) {
            long c = bookingRepository.countByListingOwnerUserIdAndStatus(userId, bs);
            if (c > 0) {
                statusMap.put(bs.name(), c);
            }
        }
        analytics.setBookingsByStatus(statusMap);

        // Calculate utilization rate
        long totalBikes = rentalListingRepository.countByOwnerUserId(userId);
        long activeRentals = bookingRepository.countByListingOwnerUserIdAndStatus(userId, BookingStatus.ACTIVE);
        double util = totalBikes > 0 ? ((double) activeRentals / (double) totalBikes) * 100.0 : 0.0;
        analytics.setOverallUtilization(Math.round(util * 10.0) / 10.0);

        return analytics;
    }

    private BookingOwnerDto toBookingOwnerDto(Booking b) {
        BookingOwnerDto dto = new BookingOwnerDto();
        dto.setId(b.getId());
        dto.setListingId(b.getListing().getId());
        dto.setBikeTitle(b.getListing().getBikeTitle());
        dto.setPrimaryImageUrl(b.getListing().getPrimaryImageUrl());
        dto.setRenterUserId(b.getRenterUserId());
        if (b.getRentalPeriod() != null) {
            dto.setStartTime(b.getRentalPeriod().lower());
            dto.setEndTime(b.getRentalPeriod().upper());
        }
        dto.setStatus(b.getStatus());
        dto.setPaymentStatus(b.getPaymentStatus());
        dto.setPricingUnit(b.getPricingUnit());
        dto.setUnitPrice(b.getUnitPrice());
        dto.setTotalAmount(b.getTotalAmount());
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
