package com.ridersync.auth.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/admin")
public class AdminSystemController {

    private final com.ridersync.auth.service.AdminAnalyticsService adminAnalyticsService;

    public AdminSystemController(com.ridersync.auth.service.AdminAnalyticsService adminAnalyticsService) {
        this.adminAnalyticsService = adminAnalyticsService;
    }

    @GetMapping("/analytics/growth")
    public ResponseEntity<List<com.ridersync.auth.dto.DailyCount>> getUserGrowth(@RequestParam(defaultValue = "7") int days) {
        return ResponseEntity.ok(adminAnalyticsService.getUserGrowthStats(days));
    }

    @GetMapping("/health-check")
    public ResponseEntity<Map<String, String>> getSystemHealth() {
        return ResponseEntity.ok(adminAnalyticsService.getSystemHealth());
    }
}
