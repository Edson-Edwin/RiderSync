package com.ridersync.rides.push;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rides/me/update-push")
public class RidePushDevices {
    private final JdbcTemplate db;
    private final Environment env;

    public RidePushDevices(JdbcTemplate db, Environment env) {
        this.db = db;
        this.env = env;
    }

    @GetMapping("/config")
    public ResponseEntity<Map<String,Object>> config(@AuthenticationPrincipal UUID owner) {
        requireUser(owner);
        String project = env.getProperty("RIDE_PUSH_PROJECT_ID", "");
        Map<String,Object> config = new LinkedHashMap<>();
        config.put("available", !project.isBlank());
        var firebase = Map.of("projectId", project, "apiKey", env.getProperty("RIDE_PUSH_WEB_API_KEY", ""),
                "authDomain", env.getProperty("RIDE_PUSH_WEB_AUTH_DOMAIN", ""),
                "messagingSenderId", env.getProperty("RIDE_PUSH_WEB_SENDER_ID", ""),
                "appId", env.getProperty("RIDE_PUSH_WEB_APP_ID", ""));
        String vapid = env.getProperty("RIDE_PUSH_WEB_VAPID_PUBLIC_KEY", "");
        if (!firebase.values().contains("") && !vapid.isBlank()) {
            config.put("firebase", firebase);
            config.put("vapid_key", vapid);
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(config);
    }

    public record Registration(String token) {}

    @PutMapping("/devices/{installation}")
    @Transactional
    public ResponseEntity<Void> enable(@AuthenticationPrincipal UUID owner, @PathVariable UUID installation,
                                       @RequestBody Registration input) {
        requireUser(owner);
        if (env.getProperty("RIDE_PUSH_PROJECT_ID", "").isBlank())
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Device push is unavailable.");
        String token = input == null ? null : input.token();
        if (token == null || !token.matches("[A-Za-z0-9_:.%~=-]{16,2048}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid device registration.");
        lock("account-deletion:" + owner);
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL", Boolean.class))
                && !Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM auth_schema.users WHERE id=? AND is_active)", Boolean.class, owner)))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        lock("ride-push-installation:" + installation);
        lock("ride-push-token:" + token);
        // Removing an old binding also removes deliveries addressed to that account.
        db.update("DELETE FROM rides_schema.ride_push_devices WHERE (installation_id=? AND user_id<>?) OR (token=? AND installation_id<>?)",
                installation, owner, token, installation);
        Integer existing = db.queryForObject("SELECT count(*) FROM rides_schema.ride_push_devices WHERE user_id=? AND installation_id<>?",
                Integer.class, owner, installation);
        if (existing != null && existing >= 12)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Disable push on an older device first.");
        db.update("""
                INSERT INTO rides_schema.ride_push_devices(installation_id,user_id,token) VALUES (?,?,?)
                ON CONFLICT(installation_id) DO UPDATE SET token=excluded.token,updated_at=now()
                WHERE rides_schema.ride_push_devices.user_id=excluded.user_id
                """, installation, owner, token);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/devices/{installation}")
    @Transactional
    public ResponseEntity<Void> disable(@AuthenticationPrincipal UUID owner, @PathVariable UUID installation) {
        requireUser(owner);
        lock("ride-push-installation:" + installation);
        db.update("DELETE FROM rides_schema.ride_push_devices WHERE user_id=? AND installation_id=?", owner, installation);
        return ResponseEntity.noContent().build();
    }

    private void lock(String key) {
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class, key);
    }

    private static void requireUser(UUID owner) {
        if (owner == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    }
}
