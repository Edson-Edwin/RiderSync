package com.ridersync.rides.controller;

import com.ridersync.rides.service.EventRideGroupService;
import com.ridersync.rides.service.EventRideGroupService.Feed;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides")
public class EventRideGroupController {
    private final EventRideGroupService groups;
    public EventRideGroupController(EventRideGroupService groups) {this.groups=groups;}
    public record Decision(Long expectedRevision) {}

    @GetMapping("/event-groups/{eventId}")
    public ResponseEntity<Feed> feed(@PathVariable UUID eventId,@AuthenticationPrincipal UUID actor,
                @RequestHeader(value="Authorization",required=false) String authorization,@RequestParam(defaultValue="0") int page) {
        return response(groups.feed(eventId,actor,authorization,page));
    }
    @PostMapping("/event-groups/{eventId}/{rideId}/{action}")
    public ResponseEntity<Feed> act(@PathVariable UUID eventId,@PathVariable UUID rideId,@PathVariable String action,
                @AuthenticationPrincipal UUID actor,@RequestHeader(value="Authorization",required=false) String authorization,
                @RequestBody Decision body) {
        return response(groups.act(eventId,rideId,actor,authorization,action,body.expectedRevision()));
    }
    @GetMapping("/{rideId}/event-listings")
    public ResponseEntity<EventRideGroupService.OwnerListings> listings(@PathVariable UUID rideId,@AuthenticationPrincipal UUID actor,
                @RequestParam(defaultValue="0") int page) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(groups.ownerListings(rideId,actor,page));
    }
    private static ResponseEntity<Feed> response(Feed feed) {return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(feed);}
}
