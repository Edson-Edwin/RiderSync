package com.ridersync.rental.controller;

import com.ridersync.rental.service.PickupScheduleService;
import com.ridersync.rental.service.PickupScheduleService.Snapshot;
import com.ridersync.rental.service.PickupScheduleService.Update;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rent")
public class PickupScheduleController {
    private final PickupScheduleService schedules;
    public PickupScheduleController(PickupScheduleService schedules) { this.schedules = schedules; }

    @GetMapping("/bikes/{listing}/pickup-schedule")
    public ResponseEntity<Snapshot> publicSchedule(@PathVariable UUID listing) {
        return fresh(schedules.publicSchedule(listing));
    }

    @GetMapping("/owner/bikes/{listing}/pickup-schedule")
    public ResponseEntity<Snapshot> ownerSchedule(@PathVariable UUID listing, Authentication auth) {
        return fresh(schedules.ownerSchedule(listing, UUID.fromString(auth.getName())));
    }

    @PutMapping("/owner/bikes/{listing}/pickup-schedule")
    public ResponseEntity<Snapshot> save(@PathVariable UUID listing, Authentication auth, @RequestBody Update update) {
        return fresh(schedules.save(listing, UUID.fromString(auth.getName()), update));
    }

    private static ResponseEntity<Snapshot> fresh(Snapshot value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
