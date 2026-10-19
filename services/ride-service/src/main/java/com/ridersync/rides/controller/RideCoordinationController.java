package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideService;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rides/{rideId}/statuses")
public class RideCoordinationController {
  private final RideService rides;
  private final JdbcTemplate db;

  public RideCoordinationController(RideService rides, JdbcTemplate db) {
    this.rides = rides;
    this.db = db;
  }

  private void member(UUID ride, UUID user) {
    if (user == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    if (!rides.isRideMember(ride, user))
      throw new ResponseStatusException(
          HttpStatus.FORBIDDEN, "Accepted ride membership is required");
  }

  @GetMapping
  public List<Map<String, Object>> list(
      @PathVariable UUID rideId, @AuthenticationPrincipal UUID userId) {
    member(rideId, userId);
    return db.queryForList(
        "SELECT user_id,status,updated_at FROM rides_schema.rider_statuses WHERE ride_id=? AND"
            + " updated_at > now() - interval '30 minutes' ORDER BY updated_at DESC LIMIT 500",
        rideId);
  }

  @PutMapping("/me")
  public Map<String, String> update(
      @PathVariable UUID rideId,
      @AuthenticationPrincipal UUID userId,
      @RequestBody Map<String, String> input) {
    member(rideId, userId);
    String status = input.getOrDefault("status", "");
    if (!Set.of("READY", "STOPPING", "NEED_FUEL", "NEED_HELP", "RIDING").contains(status))
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid rider status");
    db.update(
        "INSERT INTO rides_schema.rider_statuses(ride_id,user_id,status) VALUES(?,?,?) ON"
            + " CONFLICT(ride_id,user_id) DO UPDATE SET status=excluded.status,updated_at=now()",
        rideId,
        userId,
        status);
    return Map.of("status", status);
  }
}
