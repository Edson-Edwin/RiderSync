package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Waypoint;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.List;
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
        this.executorService = new java.util.concurrent.ThreadPoolExecutor(2,2,0,java.util.concurrent.TimeUnit.MILLISECONDS,
                new java.util.concurrent.ArrayBlockingQueue<>(8), new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
    }

    @jakarta.annotation.PreDestroy
    public void close() { executorService.shutdownNow(); }

    private record Pair(int row,int column,String key) {}

    public double[][] getDistanceMatrix(List<Waypoint> waypoints) {
        if (graphHopperClient.usesHostedMatrix()) {
            return graphHopperClient.calculateDistanceMatrix(waypoints.stream().map(this::createWpReq).toList());
        }
        double[][] distances = new double[waypoints.size()][waypoints.size()];
        var pairs = new java.util.ArrayList<Pair>();
        for (int i=0;i<waypoints.size();i++) {
            var from=waypoints.get(i);
            for(int j=0;j<waypoints.size();j++) {
                if(i==j) continue;
                var to=waypoints.get(j);
                String key="road-matrix:v2:graphhopper:car:"+from.getLatitude()+","+from.getLongitude()+":"
                        +to.getLatitude()+","+to.getLongitude();
                pairs.add(new Pair(i,j,key));
            }
        }
        if(pairs.isEmpty()) return distances;
        List<String> cached=null;
        try {
            cached=redisTemplate.opsForValue().multiGet(pairs.stream().map(Pair::key).toList());
        } catch(RuntimeException unavailable) { log.debug("Matrix cache unavailable"); }
        var missing=new java.util.ArrayList<Pair>();
        for(int i=0;i<pairs.size();i++) {
            Pair pair=pairs.get(i);
            Double meters=cached!=null && i<cached.size()?cachedDistance(cached.get(i)):null;
            if(meters==null) missing.add(pair);
            else distances[pair.row()][pair.column()]=meters;
        }
        if(missing.isEmpty()) return distances;
        var next=new java.util.concurrent.atomic.AtomicInteger();
        long deadline=System.nanoTime()+Duration.ofSeconds(30).toNanos();
        var workers=new java.util.ArrayList<java.util.concurrent.Future<?>>();
        try {
            for(int worker=0;worker<Math.min(2,missing.size());worker++) {
                workers.add(executorService.submit(()->{
                    for(int i=next.getAndIncrement();i<missing.size();i=next.getAndIncrement()) {
                        if(Thread.currentThread().isInterrupted() || System.nanoTime()>=deadline)
                            throw new IllegalStateException("Road matrix timed out");
                        var pair=missing.get(i);
                        var route=graphHopperClient.calculateRoute(List.of(createWpReq(waypoints.get(pair.row())),
                                createWpReq(waypoints.get(pair.column()))));
                        if(route.getDistanceKm()==null) throw new IllegalStateException("Road distance unavailable");
                        double meters=route.getDistanceKm()*1000;
                        distances[pair.row()][pair.column()]=meters;
                        try { redisTemplate.opsForValue().set(pair.key(),String.valueOf(meters),Duration.ofHours(12)); }
                        catch(RuntimeException unavailable) { log.debug("Matrix cache write unavailable"); }
                    }
                }));
            }
            for(var worker:workers) worker.get(deadline-System.nanoTime(),java.util.concurrent.TimeUnit.NANOSECONDS);
            return distances;
        } catch(InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch(java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException | java.util.concurrent.RejectedExecutionException failure) {
            throw unavailable();
        } finally {
            workers.forEach(worker->worker.cancel(true));
        }
    }

    private static org.springframework.web.server.ResponseStatusException unavailable() {
        return new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                "Road distances are temporarily unavailable; the agreed stop order was kept.");
    }

    private static Double cachedDistance(String value) {
        if(value==null) return null;
        try {
            double meters=Double.parseDouble(value);
            return Double.isFinite(meters) && meters>=0 ? meters : null;
        } catch(NumberFormatException invalid) { return null; }
    }

    private com.ridersync.rides.dto.RideDto.WaypointRequest createWpReq(Waypoint wp) {
        com.ridersync.rides.dto.RideDto.WaypointRequest req = new com.ridersync.rides.dto.RideDto.WaypointRequest();
        req.setLatitude(wp.getLatitude());
        req.setLongitude(wp.getLongitude());
        return req;
    }

}
