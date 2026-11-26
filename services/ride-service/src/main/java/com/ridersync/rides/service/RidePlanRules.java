package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.util.Base58Encoder;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.TreeMap;

final class RidePlanRules {
    private final Clock clock;
    private final RideRepository rideRepository;

    RidePlanRules(Clock clock, RideRepository rideRepository) {
        this.clock = clock;
        this.rideRepository = rideRepository;
    }

    List<RideDto.WaypointRequest> orderedWaypoints(List<RideDto.WaypointRequest> submitted, List<Waypoint> previous) {
        var byOrder = new TreeMap<Integer, RideDto.WaypointRequest>();
        for (var point : submitted) {
            if (point == null || point.getSequenceOrder() == null || point.getSequenceOrder() < 0) {
                throw new RideFieldException("waypoints", RideDto.WaypointRequest.INVALID_ORDER);
            }
            if (byOrder.putIfAbsent(point.getSequenceOrder(), point) != null) {
                throw new RideFieldException("waypoints", "Multiple stops have sequence_order "
                        + point.getSequenceOrder() + ". Give each visit its own position.");
            }
        }
        // Older clients may number from one or leave gaps between stops.
        var itinerary = new ArrayList<RideDto.WaypointRequest>(byOrder.size());
        for (var point : byOrder.values()) itinerary.add(point.atPosition(itinerary.size()));
        var unmatched = new ArrayList<Waypoint>(previous == null ? List.of() : previous);
        // Resolve explicit identities first so an older, unnamed visit cannot consume a later match.
        for (var point : itinerary) {
            if (previous == null || point.getId() == null) continue;
            var old = unmatched.stream().filter(stop -> point.getId().equals(stop.getId())).findFirst()
                    .orElseThrow(() -> new RideFieldException("waypoints.id", "A stop is repeated or no longer belongs to this route. Reload the ride."));
            unmatched.remove(old);
            point.inheritStopPlan(old.getStopPlan());
        }
        for (int index = 0; index < itinerary.size(); index++) {
            var point = itinerary.get(index);
            if (point.getId() == null) {
                var match = unmatched.stream().filter(stop -> java.util.Objects.equals(point.getLatitude(), stop.getLatitude())
                        && java.util.Objects.equals(point.getLongitude(), stop.getLongitude())
                        && java.util.Objects.equals(point.getLocationName(), stop.getLocationName())).findFirst();
                match.ifPresent(stop -> { unmatched.remove(stop); point.inheritStopPlan(stop.getStopPlan()); });
            }
            if (index == 0 || index == itinerary.size() - 1) {
                if (point.suppliesStopPlan() && point.getStopPlan() != null)
                    throw new RideFieldException("waypoints.stop_plan", "Add a stop plan to an intermediate stop.");
                point.inheritStopPlan(null);
            }
        }
        return itinerary;
    }

    void validateDeparture(RideDto.CreateRideRequest request, ZonedDateTime previous, boolean planned) {
        var departure = request.getScheduledAt();
        String mode = request.getDepartureMode();
        if (mode != null) {
            switch (mode) {
                case "IMMEDIATE" -> {
                    if (departure != null) {
                        throw new RideFieldException("scheduled_at", "Remove the scheduled departure or choose a scheduled ride.");
                    }
                }
                case "SCHEDULED" -> {
                    if (departure == null) {
                        throw new RideFieldException("scheduled_at", "Choose a departure date and time for the scheduled ride.");
                    }
                }
                default -> throw new RideFieldException("departure_mode", "Choose IMMEDIATE or SCHEDULED for the departure mode.");
            }
        }
        // A route-only edit may retain its original departure, including on older rides.
        if (!planned || departure == null || (previous != null && departure.isEqual(previous))) return;
        requireFutureDeparture(departure);
    }

    void requireFutureDeparture(ZonedDateTime departure) {
        if (!departure.toInstant().truncatedTo(ChronoUnit.MICROS).isAfter(clock.instant())) {
            throw new RideFieldException("scheduled_at", "Choose a future departure date and time, or choose an immediate ride.");
        }
    }

    String generateJoinCode() {
        SecureRandom random = new SecureRandom();
        byte[] bytes = new byte[8];
        String code;
        do {
            random.nextBytes(bytes);
            String encoded = Base58Encoder.encode(bytes);
            code = encoded.substring(0, Math.min(encoded.length(), 8));
        } while (rideRepository.findByJoinCode(code).isPresent());
        return code;
    }

    static void recordRoute(Ride ride,GraphHopperClient.RouteCalculationResult route) {
        ride.setTotalDistanceKm(route.getDistanceKm());
        ride.setEstimatedDurationMin(route.getDurationMin());
        ride.setRouteProvider(route.getProvider());
    }
}
