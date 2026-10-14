package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Waypoint;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;

@Service
@SuppressWarnings("null")
public class GraphHopperMatrixService {

    private static final Logger log = LoggerFactory.getLogger(GraphHopperMatrixService.class);
    private final GraphHopperClient graphHopperClient;
    private final StringRedisTemplate redisTemplate;
    private final ExecutorService executorService;

    public GraphHopperMatrixService(GraphHopperClient graphHopperClient, StringRedisTemplate redisTemplate) {
        this.graphHopperClient = graphHopperClient;
        this.redisTemplate = redisTemplate;
        // Thread pool for matrix distance calculations to GraphHopper.
        // We use 2 threads: one for active route optimization, one for background
        // cache-miss calls. GraphHopper is single-threaded per request, so spawning
        // more caller threads than this just wastes stack memory (~512KB each).
        this.executorService = new java.util.concurrent.ThreadPoolExecutor(2, 2, 0, java.util.concurrent.TimeUnit.MILLISECONDS, new java.util.concurrent.ArrayBlockingQueue<>(256), new java.util.concurrent.ThreadPoolExecutor.CallerRunsPolicy());
    }

    @jakarta.annotation.PreDestroy
    public void close() { executorService.shutdown(); }

    public double[][] getDistanceMatrix(List<Waypoint> waypoints) {
        if (graphHopperClient.usesHostedMatrix()) {
            // A single matrix request avoids N*(N-1) calls and free API quotas.
            return graphHopperClient.calculateDistanceMatrix(waypoints.stream().map(this::createWpReq).toList());
        }
        double[][] distances = new double[waypoints.size()][waypoints.size()];
        java.util.ArrayList<CompletableFuture<Void>> pending = new java.util.ArrayList<>();
        for (int i = 0; i < waypoints.size(); i++) {
            for (int j = 0; j < waypoints.size(); j++) {
                if (i == j) continue;
                final int row = i, column = j;
                pending.add(getDistanceAsync(waypoints.get(i), waypoints.get(j))
                        .thenAccept(value -> distances[row][column] = value));
            }
        }
        CompletableFuture.allOf(pending.toArray(new CompletableFuture[0])).join();
        return distances;
    }

    /**
     * Gets the road distance between two waypoints.
     * Uses Redis as a caching layer to avoid duplicate GraphHopper calls for known routes.
     */
    public CompletableFuture<Double> getDistanceAsync(Waypoint from, Waypoint to) {
        String cacheKey = String.format("route:%s,%s:%s,%s",
                from.getLatitude(), from.getLongitude(),
                to.getLatitude(), to.getLongitude());

        return CompletableFuture.supplyAsync(() -> {
            try {
                // Check Redis cache first
                String cachedDistance = redisTemplate.opsForValue().get(cacheKey);
                if (cachedDistance != null) {
                    return Double.parseDouble(cachedDistance);
                }

                // Cache miss, call GraphHopper
                List<com.ridersync.rides.dto.RideDto.WaypointRequest> points = List.of(
                        createWpReq(from),
                        createWpReq(to)
                );
                
                GraphHopperClient.RouteCalculationResult result = graphHopperClient.calculateRoute(points);
                double distanceMeters = result.getDistanceKm() * 1000.0; // Jsprit usually works in meters or a consistent unit
                
                // Save to Redis with 30-day expiration
                redisTemplate.opsForValue().set(cacheKey, String.valueOf(distanceMeters), Duration.ofDays(30));
                
                return distanceMeters;
            } catch (Exception e) {
                log.error("Failed to fetch/cache distance for {} -> {}", from.getId(), to.getId(), e);
                // Fallback to Haversine if service fails
                return haversineDistanceMeters(from, to);
            }
        }, executorService);
    }

    private com.ridersync.rides.dto.RideDto.WaypointRequest createWpReq(Waypoint wp) {
        com.ridersync.rides.dto.RideDto.WaypointRequest req = new com.ridersync.rides.dto.RideDto.WaypointRequest();
        req.setLatitude(wp.getLatitude());
        req.setLongitude(wp.getLongitude());
        return req;
    }

    private double haversineDistanceMeters(Waypoint wp1, Waypoint wp2) {
        double R = 6371000; // Earth radius in meters
        double lat1 = wp1.getLatitude();
        double lon1 = wp1.getLongitude();
        double lat2 = wp2.getLatitude();
        double lon2 = wp2.getLongitude();
        
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) *
                        Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }
}
