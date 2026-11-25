package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubWelcomeService;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{ride}/my-buddies")
public class RideBuddyMeetingController {
    private final ClubWelcomeService service;
    public RideBuddyMeetingController(ClubWelcomeService service) { this.service=service; }
    @GetMapping
    public ResponseEntity<List<ClubWelcomeService.Meeting>> read(@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.meetings(ride,user));
    }
}
