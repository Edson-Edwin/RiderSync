package com.ridersync.auth.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.HashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/admin/health")
public class AdminHealthController {

    @PersistenceContext
    private EntityManager entityManager;

    @GetMapping
    public ResponseEntity<Map<String, Object>> getSystemHealth() {
        Map<String, Object> health = new HashMap<>();
        
        try {
            Object[] result = (Object[]) entityManager.createNativeQuery(
                "SELECT EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time())) AS uptime, " +
                "(SELECT count(*) FROM pg_stat_activity WHERE state = 'active') as active_conn"
            ).getSingleResult();

            health.put("uptime_seconds", result[0]);
            health.put("active_connections", result[1]);
            health.put("status", "UP");
        } catch (Exception e) {
            health.put("status", "DOWN");
            health.put("error", e.getMessage());
        }

        return ResponseEntity.ok(health);
    }
}
