package com.ridersync.rental.dto;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.Map;

public class RentalOwnerAnalyticsDto {
    private BigDecimal totalRevenue = BigDecimal.ZERO;
    private BigDecimal paidRevenue = BigDecimal.ZERO;
    private BigDecimal pendingRevenue = BigDecimal.ZERO;
    private long totalBookings;
    private Map<String, Long> bookingsByStatus = new HashMap<>();
    private Map<String, BigDecimal> revenueByMonth = new HashMap<>();
    private double overallUtilization = 0.0;

    public RentalOwnerAnalyticsDto() {}

    public BigDecimal getTotalRevenue() { return totalRevenue; }
    public void setTotalRevenue(BigDecimal totalRevenue) { this.totalRevenue = totalRevenue; }

    public BigDecimal getPaidRevenue() { return paidRevenue; }
    public void setPaidRevenue(BigDecimal paidRevenue) { this.paidRevenue = paidRevenue; }

    public BigDecimal getPendingRevenue() { return pendingRevenue; }
    public void setPendingRevenue(BigDecimal pendingRevenue) { this.pendingRevenue = pendingRevenue; }

    public long getTotalBookings() { return totalBookings; }
    public void setTotalBookings(long totalBookings) { this.totalBookings = totalBookings; }

    public Map<String, Long> getBookingsByStatus() { return bookingsByStatus; }
    public void setBookingsByStatus(Map<String, Long> bookingsByStatus) { this.bookingsByStatus = bookingsByStatus; }

    public Map<String, BigDecimal> getRevenueByMonth() { return revenueByMonth; }
    public void setRevenueByMonth(Map<String, BigDecimal> revenueByMonth) { this.revenueByMonth = revenueByMonth; }

    public double getOverallUtilization() { return overallUtilization; }
    public void setOverallUtilization(double overallUtilization) { this.overallUtilization = overallUtilization; }
}
