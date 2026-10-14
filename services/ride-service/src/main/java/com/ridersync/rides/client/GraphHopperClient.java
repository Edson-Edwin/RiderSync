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
    @Value("${routing.provider:graphhopper}")
    private String provider = "graphhopper";
    @Value("${routing.api-url:https://api.openrouteservice.org}")
    private String routingApiUrl = "https://api.openrouteservice.org";
    @Value("${routing.api-key:}")
    private String routingApiKey = "";
    @Value("${routing.allow-estimates:true}")
    private boolean allowEstimates = true;

    public boolean usesHostedMatrix() { return "openrouteservice".equals(provider); }

    private Map<String, Object> hostedRequest(String path, Map<String, Object> body) {
        if (routingApiKey.isBlank()) throw new IllegalStateException("ROUTING_API_KEY is required");
        org.springframework.http.HttpHeaders headers = new org.springframework.http.HttpHeaders();
        headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        headers.set("Authorization", routingApiKey);
        return restTemplate.postForObject(routingApiUrl + path,
                new org.springframework.http.HttpEntity<>(body, headers), Map.class);
    }

    public double[][] calculateDistanceMatrix(List<RideDto.WaypointRequest> waypoints) {
        try {
            List<List<Double>> coordinates = waypoints.stream()
                    .map(w -> List.of(w.getLongitude(), w.getLatitude())).toList();
            Map<String, Object> response = hostedRequest("/v2/matrix/driving-car",
                    Map.of("locations", coordinates, "metrics", List.of("distance")));
            List<List<Number>> distances = (List<List<Number>>) response.get("distances");
            if (distances.size() != waypoints.size()) throw new IllegalStateException("Invalid routing matrix");
            double[][] result = new double[distances.size()][distances.size()];
            for (int i = 0; i < result.length; i++) {
                if (distances.get(i).size() != result.length) throw new IllegalStateException("Invalid routing matrix");
                for (int j = 0; j < result.length; j++) {
                    Number distance = distances.get(i).get(j);
                    if (distance == null || !Double.isFinite(distance.doubleValue()) || distance.doubleValue() < 0) {
                        throw new IllegalStateException("No road route between the selected stops");
                    }
                    result[i][j] = distance.doubleValue();
                }
            }
            return result;
        } catch (Exception unavailable) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Road routing is temporarily unavailable");
        }
    }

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
            if (usesHostedMatrix()) {
                List<List<Double>> coordinates = waypoints.stream()
                        .map(w -> List.of(w.getLongitude(), w.getLatitude())).toList();
                Map<String, Object> response = hostedRequest("/v2/directions/driving-car",
                        Map.of("coordinates", coordinates));
                List<Map<String, Object>> routes = (List<Map<String, Object>>) response.get("routes");
                Map<String, Object> summary = (Map<String, Object>) routes.get(0).get("summary");
                return new RouteCalculationResult(((Number) summary.get("distance")).doubleValue() / 1000.0,
                        ((Number) summary.get("duration")).doubleValue() / 60.0);
            }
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
            log.warn("Road routing provider unavailable ({})", provider);
        }

        if (!allowEstimates) throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Road routing is temporarily unavailable");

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
