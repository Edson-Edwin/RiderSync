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
        try {
            CompletableFuture.allOf(pending.toArray(new CompletableFuture[0])).join();
        } catch (java.util.concurrent.CompletionException failure) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,"Road distances are unavailable; the agreed stop order was kept.");
        }
        return distances;
    }

    /**
     * Gets the road distance between two waypoints.
     * Uses Redis as a caching layer to avoid duplicate GraphHopper calls for known routes.
     */
    public CompletableFuture<Double> getDistanceAsync(Waypoint from, Waypoint to) {
        String cacheKey = String.format("road-matrix:v2:graphhopper:car:%s,%s:%s,%s",
                from.getLatitude(), from.getLongitude(),
                to.getLatitude(), to.getLongitude());

        return CompletableFuture.supplyAsync(() -> {
            try {
                String cached = redisTemplate.opsForValue().get(cacheKey);
                if (cached!=null) {
                    double meters = Double.parseDouble(cached);
                    if (Double.isFinite(meters) && meters>=0) return meters;
                }
            } catch (RuntimeException cacheFailure) {
                log.debug("Road matrix cache read unavailable");
            }
            var route = graphHopperClient.calculateRoute(List.of(createWpReq(from),createWpReq(to)));
            if (route.getDistanceKm()==null) throw new IllegalStateException("No road distance available");
            double distanceMeters=route.getDistanceKm()*1000.0;
            try {
                redisTemplate.opsForValue().set(cacheKey,String.valueOf(distanceMeters),Duration.ofHours(12));
            } catch (RuntimeException cacheFailure) {
                log.debug("Road matrix cache write unavailable");
            }
            return distanceMeters;
        }, executorService);
    }

    private com.ridersync.rides.dto.RideDto.WaypointRequest createWpReq(Waypoint wp) {
        com.ridersync.rides.dto.RideDto.WaypointRequest req = new com.ridersync.rides.dto.RideDto.WaypointRequest();
        req.setLatitude(wp.getLatitude());
        req.setLongitude(wp.getLongitude());
        return req;
    }

}
