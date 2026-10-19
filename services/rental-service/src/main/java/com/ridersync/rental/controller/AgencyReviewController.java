package com.ridersync.rental.controller;

import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rent/admin/agencies")
public class AgencyReviewController {
  private final JdbcTemplate db;

  public AgencyReviewController(JdbcTemplate db) {
    this.db = db;
  }

  @GetMapping
  public Object list(
      @RequestParam(defaultValue = "PENDING") String status,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "false") boolean paginate) {
    if (!Set.of("PENDING", "VERIFIED", "REJECTED").contains(status) || page < 0 || page > 100000)
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    var items =
        db.queryForList(
            "SELECT"
                + " id,owner_user_id,name,license_number,license_validity,licensing_authority,address,verification_status,verification_note,verified_at,updated_at"
                + " FROM rental_schema.agencies WHERE verification_status=? ORDER BY created_at"
                + " DESC,id DESC LIMIT 25 OFFSET ?",
            status,
            page * 25);
    return paginate
        ? Map.of(
            "items",
            items,
            "page_count",
            (db.queryForObject(
                        "SELECT count(*) FROM rental_schema.agencies WHERE verification_status=?",
                        Long.class,
                        status)
                    + 24)
                / 25)
        : items;
  }

  @PatchMapping("/{id}")
  @Transactional
  public Map<String, String> review(
      @PathVariable UUID id,
      @AuthenticationPrincipal UUID admin,
      @RequestBody Map<String, String> body) {
    String status = body.getOrDefault("status", ""), note = body.getOrDefault("note", "").trim();
    if (!Set.of("PENDING", "VERIFIED", "REJECTED").contains(status)
        || note.isEmpty()
        || note.length() > 2000)
      throw new ResponseStatusException(
          HttpStatus.BAD_REQUEST, "Choose a review outcome and record a reason");
    var rows =
        db.queryForList(
            "SELECT owner_user_id,license_number,license_validity,licensing_authority FROM"
                + " rental_schema.agencies WHERE id=? FOR UPDATE",
            id);
    if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
    var row = rows.get(0);
    if (admin.equals(row.get("owner_user_id")))
      throw new ResponseStatusException(
          HttpStatus.FORBIDDEN, "An administrator cannot verify their own agency");
    if (status.equals("VERIFIED")
        && (row.get("license_number") == null
            || row.get("license_number").toString().isBlank()
            || row.get("licensing_authority") == null
            || row.get("licensing_authority").toString().isBlank()
            || row.get("license_validity") == null
            || ((java.sql.Date) row.get("license_validity"))
                .toLocalDate()
                .isBefore(java.time.LocalDate.now())))
      throw new ResponseStatusException(
          HttpStatus.CONFLICT, "Current licence details are required for verification");
    db.update(
        "UPDATE rental_schema.agencies SET"
            + " verification_status=?,verification_note=?,verified_at=CASE WHEN ?='VERIFIED' THEN"
            + " now() ELSE NULL END,updated_at=now() WHERE id=?",
        status,
        note,
        status,
        id);
    db.update(
        "INSERT INTO rental_schema.agency_review_audit(id,agency_id,actor_id,status,note)"
            + " VALUES(?,?,?,?,?)",
        UUID.randomUUID(),
        id,
        admin,
        status,
        note);
    return Map.of("status", status);
  }

  @GetMapping("/audit")
  public List<Map<String, Object>> audit() {
    return db.queryForList(
        "SELECT * FROM rental_schema.agency_review_audit ORDER BY created_at DESC LIMIT 100");
  }
}
