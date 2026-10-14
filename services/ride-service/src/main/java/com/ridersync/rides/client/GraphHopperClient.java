package com.ridersync.rides.client;

import com.ridersync.rides.dto.RideDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;

@Component
@SuppressWarnings({"null", "unchecked"})
public class GraphHopperClient {

    private static final Logger log = LoggerFactory.getLogger(GraphHopperClient.class);
    private final RestTemplate restTemplate;
    private final String graphhopperUrl;

    public GraphHopperClient(@Value("${graphhopper.url:http://localhost:8989}") String graphhopperUrl) {
        org.springframework.http.client.SimpleClientHttpRequestFactory factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(15000);
        this.restTemplate = new RestTemplate(factory);
        this.graphhopperUrl = graphhopperUrl;
    }

    public RouteCalculationResult calculateRoute(List<RideDto.WaypointRequest> waypoints) {
        if (waypoints == null || waypoints.size() < 2) {
            return new RouteCalculationResult(0.0, 0.0);
        }

        try {
            StringBuilder urlBuilder = new StringBuilder(graphhopperUrl + "/route?profile=car&vehicle=car");
            for (RideDto.WaypointRequest wp : waypoints) {
                urlBuilder.append("&point=").append(wp.getLatitude()).append(",").append(wp.getLongitude());
            }

            Map<String, Object> response = restTemplate.getForObject(urlBuilder.toString(), Map.class);
            if (response != null && response.containsKey("paths")) {
                List<Map<String, Object>> paths = (List<Map<String, Object>>) response.get("paths");
                if (!paths.isEmpty()) {
                    Map<String, Object> path = paths.get(0);
                    Double distanceMeters = ((Number) path.getOrDefault("distance", 0.0)).doubleValue();
                    Double timeMillis = ((Number) path.getOrDefault("time", 0.0)).doubleValue();
                    
                    double distanceKm = Math.round((distanceMeters / 1000.0) * 100.0) / 100.0;
                    double durationMin = Math.round((timeMillis / 60000.0) * 10.0) / 10.0;
                    
                    return new RouteCalculationResult(distanceKm, durationMin);
                }
            }
        } catch (Exception e) {
            log.warn("Failed to contact GraphHopper routing engine at {}. Falling back to straight-line distance. Error: {}", graphhopperUrl, e.getMessage());
        }

        // Fallback straight-line distance calculation if GraphHopper container is starting or offline
        double totalDistanceKm = 0.0;
        for (int i = 0; i < waypoints.size() - 1; i++) {
            RideDto.WaypointRequest wp1 = waypoints.get(i);
            RideDto.WaypointRequest wp2 = waypoints.get(i + 1);
            totalDistanceKm += haversineDistance(wp1.getLatitude(), wp1.getLongitude(), wp2.getLatitude(), wp2.getLongitude());
        }

        double totalDurationMin = (totalDistanceKm / 60.0) * 60.0; // Assume 60 km/h average speed
        return new RouteCalculationResult(Math.round(totalDistanceKm * 100.0) / 100.0, Math.round(totalDurationMin * 10.0) / 10.0);
    }

    private double haversineDistance(double lat1, double lon1, double lat2, double lon2) {
        double R = 6371; // Earth radius in km
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) *
                        Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    public static class RouteCalculationResult {
        private final double distanceKm;
        private final double durationMin;

        public RouteCalculationResult(double distanceKm, double durationMin) {
            this.distanceKm = distanceKm;
            this.durationMin = durationMin;
        }

        public double getDistanceKm() { return distanceKm; }
        public double getDurationMin() { return durationMin; }
    }
}
