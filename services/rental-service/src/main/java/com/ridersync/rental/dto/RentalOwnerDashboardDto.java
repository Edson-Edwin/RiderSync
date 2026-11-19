package com.ridersync.rental.dto;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class RentalOwnerDashboardDto {

    public static class OverviewStats {
        private long totalBikes;
        private long activeListings;
        private long pendingBookings;
        private long confirmedBookings;
        private long activeRentals;
        private long completedRentals;
        private BigDecimal unpaidAmount = BigDecimal.ZERO;
        private double utilizationRate = 0.0;

        public OverviewStats() {}

        public long getTotalBikes() { return totalBikes; }
        public void setTotalBikes(long totalBikes) { this.totalBikes = totalBikes; }

        public long getActiveListings() { return activeListings; }
        public void setActiveListings(long activeListings) { this.activeListings = activeListings; }

        public long getPendingBookings() { return pendingBookings; }
        public void setPendingBookings(long pendingBookings) { this.pendingBookings = pendingBookings; }

        public long getConfirmedBookings() { return confirmedBookings; }
        public void setConfirmedBookings(long confirmedBookings) { this.confirmedBookings = confirmedBookings; }

        public long getActiveRentals() { return activeRentals; }
        public void setActiveRentals(long activeRentals) { this.activeRentals = activeRentals; }

        public long getCompletedRentals() { return completedRentals; }
        public void setCompletedRentals(long completedRentals) { this.completedRentals = completedRentals; }

        /** @deprecated Use financialSummary for the source and meaning of each amount. */
        @Deprecated public BigDecimal getTotalRevenue() { return null; }

        public BigDecimal getUnpaidAmount() { return unpaidAmount; }
        public void setUnpaidAmount(BigDecimal unpaidAmount) { this.unpaidAmount = unpaidAmount; }

        public double getUtilizationRate() { return utilizationRate; }
        public void setUtilizationRate(double utilizationRate) { this.utilizationRate = utilizationRate; }
    }

    public static class BikePerformance {
        private UUID listingId;
        private String bikeTitle;
        private String status;
        private long bookingsCount;
        private BigDecimal bookedValue = BigDecimal.ZERO;
        private double utilization = 0.0;

        public BikePerformance() {}

        public UUID getListingId() { return listingId; }
        public void setListingId(UUID listingId) { this.listingId = listingId; }

        public String getBikeTitle() { return bikeTitle; }
        public void setBikeTitle(String bikeTitle) { this.bikeTitle = bikeTitle; }

        public String getStatus() { return status; }
        public void setStatus(String status) { this.status = status; }

        public long getBookingsCount() { return bookingsCount; }
        public void setBookingsCount(long bookingsCount) { this.bookingsCount = bookingsCount; }

        public BigDecimal getBookedValue() { return bookedValue; }
        public void setBookedValue(BigDecimal bookedValue) { this.bookedValue = bookedValue; }

        /** @deprecated See bookedValue for the value of reservations. */
        @Deprecated public BigDecimal getRevenue() { return null; }

        public double getUtilization() { return utilization; }
        public void setUtilization(double utilization) { this.utilization = utilization; }
    }

    public static class DashboardAlert {
        private String type; // WARNING, INFO, URGENT
        private String message;
        private String actionUrl;

        public DashboardAlert() {}

        public DashboardAlert(String type, String message, String actionUrl) {
            this.type = type;
            this.message = message;
            this.actionUrl = actionUrl;
        }

        public String getType() { return type; }
        public void setType(String type) { this.type = type; }

        public String getMessage() { return message; }
        public void setMessage(String message) { this.message = message; }

        public String getActionUrl() { return actionUrl; }
        public void setActionUrl(String actionUrl) { this.actionUrl = actionUrl; }
    }

    private OwnerFinancialSummary financialSummary;

    public OwnerFinancialSummary getFinancialSummary() { return financialSummary; }
    public void setFinancialSummary(OwnerFinancialSummary summary) { this.financialSummary = summary; }

    private OverviewStats overview = new OverviewStats();
    private List<BookingOwnerDto> upcomingBookings = new ArrayList<>();
    private List<BookingOwnerDto> activeRentals = new ArrayList<>();
    private List<BikePerformance> bikePerformance = new ArrayList<>();
    private List<DashboardAlert> alerts = new ArrayList<>();

    public RentalOwnerDashboardDto() {}

    public OverviewStats getOverview() { return overview; }
    public void setOverview(OverviewStats overview) { this.overview = overview; }

    public List<BookingOwnerDto> getUpcomingBookings() { return upcomingBookings; }
    public void setUpcomingBookings(List<BookingOwnerDto> upcomingBookings) { this.upcomingBookings = upcomingBookings; }

    public List<BookingOwnerDto> getActiveRentals() { return activeRentals; }
    public void setActiveRentals(List<BookingOwnerDto> activeRentals) { this.activeRentals = activeRentals; }

    public List<BikePerformance> getBikePerformance() { return bikePerformance; }
    public void setBikePerformance(List<BikePerformance> bikePerformance) { this.bikePerformance = bikePerformance; }

    public List<DashboardAlert> getAlerts() { return alerts; }
    public void setAlerts(List<DashboardAlert> alerts) { this.alerts = alerts; }
}
