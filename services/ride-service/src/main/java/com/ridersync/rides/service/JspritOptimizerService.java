package com.ridersync.rides.service;

import com.graphhopper.jsprit.core.algorithm.VehicleRoutingAlgorithm;
import com.graphhopper.jsprit.core.algorithm.box.Jsprit;
import com.graphhopper.jsprit.core.problem.Location;
import com.graphhopper.jsprit.core.problem.VehicleRoutingProblem;
import com.graphhopper.jsprit.core.util.VehicleRoutingTransportCostsMatrix;
import com.graphhopper.jsprit.core.problem.job.Service;
import com.graphhopper.jsprit.core.problem.solution.VehicleRoutingProblemSolution;
import com.graphhopper.jsprit.core.problem.solution.route.VehicleRoute;
import com.graphhopper.jsprit.core.problem.solution.route.activity.TourActivity;
import com.graphhopper.jsprit.core.problem.vehicle.VehicleImpl;
import com.graphhopper.jsprit.core.problem.vehicle.VehicleType;
import com.graphhopper.jsprit.core.problem.vehicle.VehicleTypeImpl;
import com.graphhopper.jsprit.core.util.Solutions;
import com.ridersync.rides.domain.Waypoint;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Collectors;

@org.springframework.stereotype.Service
public class JspritOptimizerService {

    private static final Logger log = LoggerFactory.getLogger(JspritOptimizerService.class);
    private final GraphHopperMatrixService matrixService;

    public JspritOptimizerService(GraphHopperMatrixService matrixService) {
        this.matrixService = matrixService;
    }

    /**
     * Optimizes the order of waypoints for a Traveling Salesperson Problem (TSP).
     * The first waypoint is locked as the starting location.
     */
    public List<Waypoint> optimizeWaypoints(List<Waypoint> waypoints) {
        if (waypoints == null || waypoints.size() <= 2) {
            return waypoints; // Nothing to optimize
        }

        Waypoint startPoint = waypoints.get(0);
        List<Waypoint> pointsToVisit = waypoints.subList(1, waypoints.size());

        // 1. Build the true road cost matrix using concurrent calls and Redis cache
        VehicleRoutingTransportCostsMatrix.Builder matrixBuilder = VehicleRoutingTransportCostsMatrix.Builder.newInstance(true);
        List<CompletableFuture<Void>> futures = new ArrayList<>();

        for (Waypoint from : waypoints) {
            for (Waypoint to : waypoints) {
                if (from.getId().equals(to.getId())) {
                    synchronized (matrixBuilder) {
                        matrixBuilder.addTransportDistance(from.getId().toString(), to.getId().toString(), 0.0);
                        matrixBuilder.addTransportTime(from.getId().toString(), to.getId().toString(), 0.0);
                    }
                    continue;
                }

                CompletableFuture<Void> future = matrixService.getDistanceAsync(from, to).thenAccept(distance -> {
                    synchronized (matrixBuilder) {
                        matrixBuilder.addTransportDistance(from.getId().toString(), to.getId().toString(), distance);
                        matrixBuilder.addTransportTime(from.getId().toString(), to.getId().toString(), distance / 16.6);
                    }
                });
                futures.add(future);
            }
        }

        // Wait for all matrix calculations to complete
        CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).join();
        VehicleRoutingTransportCostsMatrix costMatrix = matrixBuilder.build();

        // 2. Set up Jsprit problem
        VehicleType type = VehicleTypeImpl.Builder.newInstance("motorcycle").build();
        VehicleImpl vehicle = VehicleImpl.Builder.newInstance("rider")
                .setStartLocation(Location.newInstance(startPoint.getId().toString()))
                .setType(type)
                .setReturnToDepot(false) // Assuming they don't necessarily end exactly where they started
                .build();

        VehicleRoutingProblem.Builder vrpBuilder = VehicleRoutingProblem.Builder.newInstance()
                .setRoutingCost(costMatrix)
                .addVehicle(vehicle);

        // Add waypoints as services to visit
        for (Waypoint wp : pointsToVisit) {
            Service service = Service.Builder.newInstance(wp.getId().toString())
                    .setLocation(Location.newInstance(wp.getId().toString()))
                    .build();
            vrpBuilder.addJob(service);
        }

        VehicleRoutingProblem problem = vrpBuilder.build();

        // 3. Configure Jsprit solver — single-threaded is correct for the small
        // waypoint sets in a ride-sharing app (<20 stops per ride).
        // Multi-threading Jsprit only helps for 100s+ of nodes and it creates
        // CPU/memory spikes that compete with all other services on this server.
        VehicleRoutingAlgorithm algorithm = Jsprit.Builder.newInstance(problem)
                .setProperty(Jsprit.Parameter.THREADS, "1")
                .buildAlgorithm();

        log.info("Starting Jsprit optimization for {} waypoints using 1 thread", waypoints.size());
        
        // 4. Solve the problem
        java.util.Collection<VehicleRoutingProblemSolution> solutions = algorithm.searchSolutions();
        VehicleRoutingProblemSolution bestSolution = Solutions.bestOf(solutions);

        // 5. Extract optimized order
        List<Waypoint> optimizedWaypoints = new ArrayList<>();
        optimizedWaypoints.add(startPoint);
        startPoint.setSequenceOrder(1);

        if (bestSolution != null && !bestSolution.getRoutes().isEmpty()) {
            VehicleRoute route = bestSolution.getRoutes().iterator().next();
            int order = 2;
            
            // Create a lookup map for faster mapping
            Map<String, Waypoint> waypointMap = waypoints.stream()
                    .collect(Collectors.toMap(wp -> wp.getId().toString(), wp -> wp));
            
            for (TourActivity activity : route.getActivities()) {
                Waypoint wp = waypointMap.get(activity.getLocation().getId());
                if (wp != null) {
                    wp.setSequenceOrder(order++);
                    optimizedWaypoints.add(wp);
                }
            }
            
            // Add any unassigned waypoints at the end just in case
            for (Waypoint wp : pointsToVisit) {
                if (!optimizedWaypoints.contains(wp)) {
                    wp.setSequenceOrder(order++);
                    optimizedWaypoints.add(wp);
                }
            }
            
            log.info("Jsprit optimization successful. Initial cost: {}, Final cost: {}", 
                    Solutions.bestOf(solutions).getCost(), bestSolution.getCost());
        } else {
            log.warn("Jsprit could not find a solution. Returning original order.");
            return waypoints;
        }

        return optimizedWaypoints;
    }
}
