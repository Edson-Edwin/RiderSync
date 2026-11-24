package com.ridersync.rides.controller;

import com.ridersync.rides.service.RidePlanUpdateService;
import com.ridersync.rides.service.RidePlanUpdateService.Feed;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{rideId}")
public class RidePlanUpdateController {
    private final RidePlanUpdateService updates;
    public RidePlanUpdateController(RidePlanUpdateService updates) { this.updates=updates; }
    public record Reminder(UUID requestId) {}
    public record Cancel(String reason) {}

    @GetMapping("/updates")
    public ResponseEntity<Feed> feed(@PathVariable UUID rideId,@AuthenticationPrincipal UUID actor,
            @RequestParam(name="before_version",required=false) Long before) {
        return result(updates.feed(rideId,actor,before));
    }
    @PostMapping("/updates/{version}/ack")
    public ResponseEntity<Feed> acknowledge(@PathVariable UUID rideId,@AuthenticationPrincipal UUID actor,@PathVariable long version) {
        return result(updates.acknowledge(rideId,actor,version));
    }
    @PostMapping("/updates/{version}/remind")
    public ResponseEntity<Feed> remind(@PathVariable UUID rideId,@AuthenticationPrincipal UUID actor,@PathVariable long version,
                                       @RequestBody Reminder body) {
        return result(updates.remind(rideId,actor,version,body.requestId()));
    }
    @PostMapping("/cancel")
    public ResponseEntity<Feed> cancel(@PathVariable UUID rideId,@AuthenticationPrincipal UUID actor,@RequestBody Cancel body) {
        return result(updates.cancel(rideId,actor,body.reason()));
    }
    private static ResponseEntity<Feed> result(Feed feed) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(feed); }
}
