package com.ridersync.rides.controller;

import com.ridersync.rides.dto.DailyCount;
import com.ridersync.rides.repository.RideRepository;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.ZonedDateTime;
import java.util.List;

@RestController
@RequestMapping("/api/v1/rides/admin/analytics")
public class AdminRideController {

    private final RideRepository rideRepository;

    public AdminRideController(RideRepository rideRepository) {
        this.rideRepository = rideRepository;
    }

    @GetMapping("/growth")
    public ResponseEntity<List<DailyCount>> getRideGrowth(@RequestParam(defaultValue = "7") int days) {
        ZonedDateTime startDate = ZonedDateTime.now().minusDays(days);
        return ResponseEntity.ok(rideRepository.getRideGrowthStats(startDate));
    }
}
