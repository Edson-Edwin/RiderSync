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

    public boolean usesHostedMatrix() { return "openrouteservice".equals(provider) || "osrm".equals(provider); }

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
            Map<String,Object> response = "osrm".equals(provider)
                    ? osrmRequest("table",waypoints,"annotations=distance")
                    : hostedRequest("/v2/matrix/driving-car",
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

    private Map<String,Object> osrmRequest(String operation,List<RideDto.WaypointRequest> points,String query) {
        String coordinates=points.stream().map(p->p.getLongitude()+","+p.getLatitude())
                .collect(java.util.stream.Collectors.joining(";"));
        var response=restTemplate.getForObject(routingApiUrl.replaceAll("/+$","")+"/"+operation+"/v1/driving/"+coordinates+"?"+query,Map.class);
        if(response==null || !"Ok".equals(response.get("code"))) throw new IllegalStateException("Road routing unavailable");
        return response;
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
            return new RouteCalculationResult(null,null,"unavailable");
        }

        try {
            if ("osrm".equals(provider)) {
                var response=osrmRequest("route",waypoints,"overview=false");
                var routes=(List<Map<String,Object>>)response.get("routes");
                var route=routes.get(0);
                return new RouteCalculationResult(metric(route,"distance")/1000.0,metric(route,"duration")/60.0,provider);
            }
            if (usesHostedMatrix()) {
                List<List<Double>> coordinates = waypoints.stream()
                        .map(w -> List.of(w.getLongitude(), w.getLatitude())).toList();
                Map<String, Object> response = hostedRequest("/v2/directions/driving-car",
                        Map.of("coordinates", coordinates));
                List<Map<String, Object>> routes = (List<Map<String, Object>>) response.get("routes");
                Map<String, Object> summary = (Map<String, Object>) routes.get(0).get("summary");
                return new RouteCalculationResult(metric(summary,"distance") / 1000.0,metric(summary,"duration") / 60.0,provider);
            }
            if (!"graphhopper".equals(provider)) throw new IllegalStateException("Unknown routing provider");
            StringBuilder urlBuilder = new StringBuilder(graphhopperUrl + "/route?profile=car&vehicle=car");
            for (RideDto.WaypointRequest wp : waypoints) {
                urlBuilder.append("&point=").append(wp.getLatitude()).append(",").append(wp.getLongitude());
            }

            Map<String, Object> response = restTemplate.getForObject(urlBuilder.toString(), Map.class);
            if (response != null && response.containsKey("paths")) {
                List<Map<String, Object>> paths = (List<Map<String, Object>>) response.get("paths");
                if (!paths.isEmpty()) {
                    Map<String, Object> path = paths.get(0);
                    Double distanceMeters = metric(path,"distance");
                    Double timeMillis = metric(path,"time");
                    
                    double distanceKm = distanceMeters / 1000.0;
                    double durationMin = timeMillis / 60000.0;
                    
                    return new RouteCalculationResult(distanceKm,durationMin,provider);
                }
            }
        } catch (Exception e) {
            log.warn("Road routing provider unavailable ({})", provider);
        }

        if (!allowEstimates) throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Road routing is temporarily unavailable");

        // Local planners can still save agreed stops while the router is unavailable.
        return new RouteCalculationResult(null,null,"unavailable");
    }

    private static double metric(Map<String,Object> source,String key) {
        if (!(source.get(key) instanceof Number number) || !Double.isFinite(number.doubleValue()) || number.doubleValue()<=0)
            throw new IllegalArgumentException("Invalid route summary");
        return number.doubleValue();
    }

    public static class RouteCalculationResult {
        private final Double distanceKm;
        private final Double durationMin;
        private final String provider;

        public RouteCalculationResult(double distanceKm,double durationMin) { this(distanceKm,durationMin,null); }
        private RouteCalculationResult(Double distanceKm,Double durationMin,String provider) {
            this.distanceKm=distanceKm;
            this.durationMin=durationMin;
            this.provider=provider;
        }
        public Double getDistanceKm() { return distanceKm; }
        public Double getDurationMin() { return durationMin; }
        public String getProvider() { return provider; }
    }
}
