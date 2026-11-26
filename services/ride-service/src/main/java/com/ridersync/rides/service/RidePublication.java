package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideBriefing;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.repository.WaypointRepository;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.util.List;
import java.util.UUID;

final class RidePublication {
    private final RideRepository rideRepository;
    private final WaypointRepository waypointRepository;
    private final RideParticipantRepository participantRepository;
    private final GraphHopperClient graphHopperClient;
    private final RideEventPublisher eventPublisher;
    private final Clock clock;
    private final TransactionTemplate transactions;
    private final JdbcTemplate db;
    private final RideViews views;
    private final RidePlanRules rules;
    private final RideDraftService drafts;

    RidePublication(RideRepository rideRepository,
            WaypointRepository waypointRepository,
            RideParticipantRepository participantRepository,
            GraphHopperClient graphHopperClient,
            RideEventPublisher eventPublisher,
            Clock clock,
            TransactionTemplate transactions,
            JdbcTemplate db,
            RideViews views,
            RidePlanRules rules,
            RideDraftService drafts) {
        this.rideRepository = rideRepository;
        this.waypointRepository = waypointRepository;
        this.participantRepository = participantRepository;
        this.graphHopperClient = graphHopperClient;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
        this.transactions = transactions;
        this.db = db;
        this.views = views;
        this.rules = rules;
        this.drafts = drafts;
    }

    RideDto.RideResponse publish(UUID creatorId, RideDto.CreateRideRequest request, UUID key, Long draftRevision, UUID draftRequestId) {
        if ((draftRevision == null) != (draftRequestId == null) || (draftRevision != null && draftRevision <= 0)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Provide both draft publication parameters.");
        }
        if (draftRequestId != null && key != null && !draftRequestId.equals(key)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The draft and publication request IDs must match.");
        }
        if (key == null) key = draftRequestId;

        var intent = PublicationIntent.of(creatorId, key, request, draftRevision);
        if (draftRevision != null) {
            var priorDraft = transactions.execute(tx -> {
                intent.lock(db);
                var previous = replay(intent, creatorId);
                return previous == null ? checkDraft(intent, creatorId, draftRevision, draftRequestId) : previous;
            });
            if (priorDraft != null) return priorDraft;
            RideDraftFields.validateImageUrl(request.getImageUrl());
        } else if (intent != null) {
            var previous = transactions.execute(tx -> replay(intent, creatorId));
            if (previous != null) return previous;
        }
        List<RideDto.WaypointRequest> itinerary;
        GraphHopperClient.RouteCalculationResult route;
        try {
            rules.validateDeparture(request, null, true);
            new RideBriefing().apply(request.getBriefing(), request.getScheduledAt(), clock);
            itinerary = rules.orderedWaypoints(request.getWaypoints(), null);
            // Routing performs external I/O outside the write transaction.
            route = graphHopperClient.calculateRoute(itinerary);
        } catch (RideFieldException | ResponseStatusException failure) {
            if (intent == null) throw failure;
            // Another attempt may already have passed final validation and be committing.
            // Wait for its decision before returning a now-stale expiry or routing error.
            return transactions.execute(tx -> {
                intent.lock(db);
                var committed = replay(intent, creatorId);
                if (committed == null) throw failure;
                return committed;
            });
        }
        return transactions.execute(tx -> {
            if (intent != null) {
                intent.lock(db);
                var previous = replay(intent, creatorId);
                if (previous != null) return previous;
            }
            if (draftRevision != null) {
                var priorDraft = checkDraft(intent, creatorId, draftRevision, draftRequestId);
                if (priorDraft != null) return priorDraft;
            }
            var ride = persistNewRide(creatorId, request, itinerary, route);
            if (draftRevision != null) drafts.finishPublication(creatorId, draftRevision, draftRequestId, ride.getId());
            if (intent != null) intent.record(db, ride.getId());
            return ride;
        });
    }

    private RideDto.RideResponse checkDraft(PublicationIntent intent, UUID creator, long revision, UUID draftKey) {
        UUID prior = drafts.checkPublication(creator, revision, draftKey);
        if (prior == null) return null;
        // A replica from the preceding release may have committed after the migration backfill.
        var ride = existingRide(prior, creator);
        intent.record(db, prior);
        return ride;
    }

    private RideDto.RideResponse replay(PublicationIntent intent, UUID creatorId) {
        UUID ride = intent.publishedRide(db);
        return ride == null ? null : existingRide(ride, creatorId);
    }

    private RideDto.RideResponse existingRide(UUID id, UUID creatorId) {
        // Replaying the key must never disclose a private ride following a change of ownership.
        Ride ride = rideRepository.findByIdWithWaypoints(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.GONE, "This published ride was deleted."));
        if (!creatorId.equals(ride.getCreatorId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This ride belongs to a different owner.");
        }
        return views.mapToRideResponse(ride, creatorId);
    }

    private RideDto.RideResponse persistNewRide(UUID creatorId, RideDto.CreateRideRequest request,
            List<RideDto.WaypointRequest> itinerary, GraphHopperClient.RouteCalculationResult routeResult) {

        String privacy = request.getPrivacy() == null ? "PUBLIC" : request.getPrivacy();
        UUID rideId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title(request.getTitle())
                .description(request.getDescription())
                .status("PLANNED")
                .privacy(privacy)
                .joinCode("PRIVATE".equals(privacy) ? rules.generateJoinCode() : null)
                .startLocationName(request.getStartLocationName())
                .endLocationName(request.getEndLocationName())
                .vehicleProfile(request.getVehicleProfile())
                .imageUrl(request.getImageUrl())
                .scheduledAt(request.getScheduledAt())
                .build();
        RidePlanRules.recordRoute(ride,routeResult);

        ride.getBriefing().apply(request.getBriefing(),request.getScheduledAt(),clock);
        ride.setImmediateDeparture("IMMEDIATE".equals(request.getDepartureMode()));
        ride = rideRepository.save(ride);

        for (RideDto.WaypointRequest wpReq : itinerary) {
            Waypoint wp = Waypoint.builder()
                    .ride(ride)
                    .sequenceOrder(wpReq.getSequenceOrder())
                    .locationName(wpReq.getLocationName())
                    .latitude(wpReq.getLatitude())
                    .longitude(wpReq.getLongitude())
                    .isStopover(Boolean.TRUE.equals(wpReq.getIsStopover()))
                    .build();
            wp.setStopPlan(wpReq.getStopPlan());
            waypointRepository.save(wp);
            ride.getWaypoints().add(wp);
        }

        RideParticipant creatorParticipant = RideParticipant.builder()
                .rideId(ride.getId())
                .userId(creatorId)
                .role("LEADER")
                .status("ACCEPTED")
                .build();
        participantRepository.saveAndFlush(creatorParticipant);

        // The route request or the database flush may have outlasted the chosen time.
        // An exception here rolls back the ride, waypoints and leader membership together.
        rules.validateDeparture(request, null, true);
        eventPublisher.publishRideCreated(ride.getId(), creatorId, ride.getTitle());

        return views.mapToRideResponse(ride, creatorId);
    }
}
