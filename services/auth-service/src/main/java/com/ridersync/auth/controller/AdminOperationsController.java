package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.service.AccountSecurityService;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/admin/operations")
public class AdminOperationsController {
  private final JdbcTemplate db;
  private final AccountSecurityService security;

  public AdminOperationsController(JdbcTemplate db, AccountSecurityService security) {
    this.db = db;
    this.security = security;
  }

  @GetMapping("/cases")
  public Object cases(
      @RequestParam(defaultValue = "OPEN") String status,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "false") boolean paginate) {
    if (!Set.of("OPEN", "IN_REVIEW", "RESOLVED", "REJECTED").contains(status)
        || page < 0
        || page > 100000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    var items =
        db.queryForList(
            "SELECT"
                + " id,user_id,category,subject,reference,description,status,resolution,created_at,updated_at"
                + " FROM auth_schema.support_cases WHERE status=? ORDER BY created_at DESC,id DESC"
                + " LIMIT 25 OFFSET ?",
            status,
            page * 25);
    return paginate
        ? Map.of(
            "items",
            items,
            "page_count",
            (db.queryForObject(
                        "SELECT count(*) FROM auth_schema.support_cases WHERE status=?",
                        Long.class,
                        status)
                    + 24)
                / 25)
        : items;
  }

  @PatchMapping("/cases/{id}")
  @Transactional
  public Map<String, String> update(
      @AuthenticationPrincipal User user,
      @PathVariable UUID id,
      @RequestBody Map<String, String> body) {
    String status = body.getOrDefault("status", ""),
        note = AccountControlController.bounded(body.get("resolution"), 2000, true);
    if (!Set.of("OPEN", "IN_REVIEW", "RESOLVED", "REJECTED").contains(status))
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    int count =
        db.update(
            "UPDATE auth_schema.support_cases SET status=?,resolution=?,updated_at=now() WHERE"
                + " id=?",
            status,
            note,
            id);
    if (count == 0) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
    security.audit(user.getId(), "CASE_" + status, id.toString(), note);
    return Map.of("status", status);
  }

  @GetMapping("/audit")
  public Object audit(
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "false") boolean paginate) {
    if (page < 0 || page > 100000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    var items =
        db.queryForList(
            "SELECT id,actor_id,action,target_id,detail,created_at FROM auth_schema.audit_log ORDER"
                + " BY created_at DESC,id DESC LIMIT 25 OFFSET ?",
            page * 25);
    return paginate
        ? Map.of(
            "items",
            items,
            "page_count",
            (db.queryForObject("SELECT count(*) FROM auth_schema.audit_log", Long.class) + 24) / 25)
        : items;
  }

  @GetMapping("/notification-failures")
  public List<Map<String, Object>> failures() {
    return db.queryForList(
        "SELECT id,topic,error_count,created_at,CASE WHEN published THEN 'HANDED_OFF' ELSE"
            + " 'RETRYING' END AS delivery_state FROM auth_schema.outbox_events WHERE error_count>0"
            + " AND topic IN ('otp.requested','password.reset.requested','security.login','account.deleted') ORDER BY"
            + " created_at DESC LIMIT 100");
  }
}
