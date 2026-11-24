package com.ridersync.rides.controller;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.ridersync.rides.service.EventTripService;
import com.ridersync.rides.service.EventTripService.Plan;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/me/event-trips")
public class EventTripController {
    private final EventTripService trips;
    public EventTripController(EventTripService trips) { this.trips=trips; }
    public record Save(@JsonProperty(value="expected_revision",required=true) Long expectedRevision,
                       @JsonProperty(value="ride_id",required=true) UUID rideId,
                       @JsonProperty(value="booking_id",required=true) UUID bookingId) {}

    @GetMapping
    public ResponseEntity<EventTripService.Directory> list(@AuthenticationPrincipal UUID user,@RequestParam(defaultValue="0") int page) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(trips.list(user,page));
    }
    @GetMapping("/{eventId}")
    public ResponseEntity<Plan> get(@PathVariable UUID eventId,@AuthenticationPrincipal UUID user,@RequestHeader(HttpHeaders.AUTHORIZATION) String auth) {
        return result(trips.get(eventId,user,auth));
    }
    @PutMapping("/{eventId}")
    public ResponseEntity<Plan> save(@PathVariable UUID eventId,@AuthenticationPrincipal UUID user,@RequestHeader(HttpHeaders.AUTHORIZATION) String auth,@RequestBody Save body) {
        return result(trips.save(eventId,user,auth,body.expectedRevision(),body.rideId(),body.bookingId()));
    }
    @DeleteMapping("/{eventId}")
    public ResponseEntity<Plan> discard(@PathVariable UUID eventId,@AuthenticationPrincipal UUID user,@RequestHeader(HttpHeaders.AUTHORIZATION) String auth,
                                        @RequestParam("expected_revision") long expected) {
        return result(trips.discard(eventId,user,auth,expected));
    }
    private static ResponseEntity<Plan> result(Plan value) {return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);}
}
