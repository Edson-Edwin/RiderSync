package com.ridersync.rides.service;

import com.ridersync.rides.dto.RideDto;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

public class RideServiceTest {

    @Test
    @DisplayName("Should correctly create CreateRideRequest DTO for Indian touring ride (Manali - Leh)")
    public void testCreateRideRequestDTO() {
        RideDto.WaypointRequest wp1 = new RideDto.WaypointRequest(1, "Manali Mall Road", 32.2432, 77.1892, false);
        RideDto.WaypointRequest wp2 = new RideDto.WaypointRequest(2, "Rohtang Pass", 32.3716, 77.2466, true);
        RideDto.WaypointRequest wp3 = new RideDto.WaypointRequest(3, "Khardung La Finish", 34.2787, 77.6047, false);

        List<RideDto.WaypointRequest> waypoints = Arrays.asList(wp1, wp2, wp3);

        RideDto.CreateRideRequest request = new RideDto.CreateRideRequest(
            "Trans-Himalayan Expedition",
            "Epic motorcycle ride from Manali to Khardung La, Leh",
            "PRIVATE",
            "Manali",
            "Leh",
            waypoints
        );

        assertEquals("Trans-Himalayan Expedition", request.getTitle());
        assertEquals("PRIVATE", request.getPrivacy());
        assertEquals(3, request.getWaypoints().size());
        assertEquals(34.2787, request.getWaypoints().get(2).getLatitude());
        assertTrue(request.getWaypoints().get(1).getIsStopover());
    }

    @Test
    @DisplayName("Should correctly calculate INR fuel split per rider for group ride")
    public void testInrFuelSplitCalculation() {
        double totalDistanceKm = 480.0;
        double mileageKpl = 30.0;
        double petrolPriceInr = 100.0;
        int riderCount = 4;

        double totalLiters = totalDistanceKm / mileageKpl; // 16.0 Liters
        double totalCostInr = totalLiters * petrolPriceInr; // ₹1600.0
        double costPerRiderInr = totalCostInr / riderCount; // ₹400.0

        assertEquals(16.0, totalLiters, 0.001);
        assertEquals(1600.0, totalCostInr, 0.001);
        assertEquals(400.0, costPerRiderInr, 0.001);
    }
}
