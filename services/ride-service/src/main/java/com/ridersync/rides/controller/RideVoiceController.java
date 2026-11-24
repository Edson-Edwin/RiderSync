package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideVoiceService;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/rides/{rideId}/voice")
public class RideVoiceController {
    private final RideVoiceService voice;

    public RideVoiceController(RideVoiceService voice) { this.voice = voice; }

    @GetMapping
    public ResponseEntity<RideVoiceService.Availability> availability(@PathVariable UUID rideId,
                                                                   @AuthenticationPrincipal UUID user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(voice.availability(rideId, user));
    }

    @PostMapping("/token")
    public ResponseEntity<RideVoiceService.Grant> join(@PathVariable UUID rideId,
                                                     @AuthenticationPrincipal UUID user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(voice.join(rideId, user));
    }
}
