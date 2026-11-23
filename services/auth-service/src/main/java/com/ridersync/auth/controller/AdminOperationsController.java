package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.service.AccountSecurityService;
import com.ridersync.auth.service.SupportCaseService;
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
  private final SupportCaseService support;
  private static final String GENERAL_AUDIT = " FROM auth_schema.audit_log WHERE left(action,5)<>'CASE_'";

  public AdminOperationsController(JdbcTemplate db, AccountSecurityService security, SupportCaseService support) {
    this.db = db;
    this.security = security;
    this.support = support;
  }

  @GetMapping("/cases")
  public Object cases(
      @AuthenticationPrincipal User user,
      @RequestParam(defaultValue = "OPEN") String status,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "false") boolean paginate) {
    return support.queue(user.getId(), status, page, paginate);
  }

  @PostMapping("/cases/{id}/claim")
  @Transactional
  public Map<String, String> claim(@AuthenticationPrincipal User user, @PathVariable UUID id) {
    if (support.claim(user.getId(), id)) security.audit(user.getId(), "CASE_CLAIMED", id.toString(), "");
    return Map.of("status", "IN_REVIEW");
  }

  public record Review(String status, String resolution, Long revision) {}

  @PatchMapping("/cases/{id}")
  @Transactional
  public Map<String, String> update(
      @AuthenticationPrincipal User user, @PathVariable UUID id, @RequestBody Review body) {
    String note = AccountControlController.bounded(body.resolution(), 2000, true);
    support.update(user.getId(), id, body.status(), note, body.revision());
    security.audit(user.getId(), "CASE_" + body.status(), id.toString(), "");
    return Map.of("status", body.status());
  }

  @GetMapping("/audit")
  public Object audit(
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "false") boolean paginate) {
    if (page < 0 || page > 100000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    var items =
        db.queryForList(
            "SELECT id,actor_id,action,target_id,detail,created_at" + GENERAL_AUDIT + " ORDER"
                + " BY created_at DESC,id DESC LIMIT 25 OFFSET ?",
            page * 25);
    return paginate
        ? Map.of(
            "items",
            items,
            "page_count",
            (db.queryForObject("SELECT count(*)" + GENERAL_AUDIT, Long.class) + 24) / 25)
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
