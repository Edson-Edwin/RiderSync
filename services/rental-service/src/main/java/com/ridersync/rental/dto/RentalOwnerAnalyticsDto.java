package com.ridersync.rental.dto;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.Map;

public class RentalOwnerAnalyticsDto {
    private OwnerFinancialSummary financialSummary;
    private long totalBookings;
    private Map<String, Long> bookingsByStatus = new HashMap<>();
    private double overallUtilization = 0.0;

    public RentalOwnerAnalyticsDto() {}

    public OwnerFinancialSummary getFinancialSummary() { return financialSummary; }
    public void setFinancialSummary(OwnerFinancialSummary summary) { this.financialSummary = summary; }

    /** @deprecated Use financialSummary.bookedValue for the value of reservations. */
    @Deprecated public BigDecimal getTotalRevenue() { return null; }
    /** @deprecated See financialSummary.collectedAmount for verified payments. */
    @Deprecated public BigDecimal getPaidRevenue() { return null; }
    /** @deprecated Use financialSummary.outstandingAmount. */
    @Deprecated public BigDecimal getPendingRevenue() {
        return financialSummary == null ? null : financialSummary.outstandingAmount();
    }

    public long getTotalBookings() { return totalBookings; }
    public void setTotalBookings(long totalBookings) { this.totalBookings = totalBookings; }

    public Map<String, Long> getBookingsByStatus() { return bookingsByStatus; }
    public void setBookingsByStatus(Map<String, Long> bookingsByStatus) { this.bookingsByStatus = bookingsByStatus; }

    /** @deprecated No dated cash movements are recorded by the rental service. */
    @Deprecated public Map<String, BigDecimal> getRevenueByMonth() { return null; }

    public double getOverallUtilization() { return overallUtilization; }
    public void setOverallUtilization(double overallUtilization) { this.overallUtilization = overallUtilization; }
}
