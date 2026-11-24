package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.*;
import com.ridersync.auth.service.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/users/me")
public class AccountControlController {
  private final JdbcTemplate db;
  private final AccountSecurityService security;
  private final UserService profiles;
  private final UserRepository users;
  private final RefreshTokenRepository sessions;
  private final PlatformAccountDeletion deletion;
  private final SupportCaseService support;

  public AccountControlController(
      JdbcTemplate db,
      AccountSecurityService security,
      UserService profiles,
      UserRepository users,
      RefreshTokenRepository sessions,
      PlatformAccountDeletion deletion,
      SupportCaseService support) {
    this.db = db;
    this.security = security;
    this.profiles = profiles;
    this.users = users;
    this.sessions = sessions;
    this.deletion = deletion;
    this.support = support;
  }

  @GetMapping("/sessions")
  public List<Map<String, Object>> sessions(@AuthenticationPrincipal User user) {
    return db.queryForList(
        "SELECT id,user_agent,ip_address,created_at,last_used_at,expires_at FROM"
            + " auth_schema.refresh_tokens WHERE user_id=? AND expires_at>now() ORDER BY"
            + " last_used_at DESC LIMIT 100",
        user.getId());
  }

  @DeleteMapping("/sessions/{id}")
  public Map<String, String> revoke(@AuthenticationPrincipal User user, @PathVariable UUID id) {
    security.revoke(user.getId(), id);
    return Map.of("message", "Session renewal revoked. Existing access expires automatically.");
  }

  @GetMapping("/security-events")
  public List<Map<String, Object>> events(@AuthenticationPrincipal User user) {
    return db.queryForList(
        "SELECT action,detail,created_at FROM auth_schema.audit_log WHERE actor_id=? ORDER BY"
            + " created_at DESC LIMIT 50",
        user.getId());
  }

  @GetMapping("/mfa")
  public Map<String, Object> mfa(@AuthenticationPrincipal User user) {
    return security.status(user.getId());
  }

  @PostMapping("/mfa/setup")
  public Map<String, String> setup(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    return security.setup(user.getId(), body.get("password"));
  }

  @PostMapping("/mfa/enable")
  public Map<String, Object> enable(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    return Map.of(
        "recovery_codes", security.enable(user.getId(), body.get("password"), body.get("code")));
  }

  @PostMapping("/mfa/disable")
  public Map<String, String> disable(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    security.disable(user.getId(), body.get("password"), body.get("code"));
    return Map.of("message", "Two-step verification disabled. Sign in again.");
  }

  @PostMapping("/export")
  @Transactional
  public Map<String, Object> export(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    security.confirmPassword(user.getId(), body.get("password"));
    security.verifyLogin(user.getId(), body.get("code"));
    security.audit(
        user.getId(),
        "ACCOUNT_EXPORT",
        user.getId().toString(),
        "Profile, garage, emergency contacts, security events and support cases exported");
    return Map.of(
        "exported_at",
        java.time.Instant.now().toString(),
        "profile",
        profiles.getUserProfile(user.getId()),
        "motorcycles",
        profiles.getUserMotorcycles(user.getId()),
        "garage_history",
        db.queryForList("""
            SELECT h.bike_id,h.id,h.kind,h.recorded_on,h.odometer_km,h.note,'OWNER_ENTERED' AS source
            FROM auth_schema.garage_history h JOIN auth_schema.motorcycles b ON b.id=h.bike_id
            WHERE b.user_id=? ORDER BY h.bike_id,h.recorded_on,h.entered_at,h.id
            """,user.getId()),
        "garage_reminders",
        db.queryForList("""
            SELECT r.bike_id,r.id,r.kind,r.label,r.due_on,r.due_km,r.status,'OWNER_ENTERED' AS source
            FROM auth_schema.garage_reminders r JOIN auth_schema.motorcycles b ON b.id=r.bike_id
            WHERE b.user_id=? ORDER BY r.bike_id,r.created_at,r.id
            """,user.getId()),
        "emergency_contacts",
        profiles.getUserEmergencyContacts(user.getId()),
        "security_events",
        events(user),
        "support_cases",
        cases(user));
  }

  @GetMapping("/support-cases")
  public List<Map<String, Object>> cases(@AuthenticationPrincipal User user) {
    return support.own(user.getId());
  }

  @PostMapping("/support-cases")
  @Transactional
  public Map<String, Object> createCase(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    security.limit(user.getId());
    String category = body.getOrDefault("category", "SUPPORT");
    if (category == null || !Set.of("SUPPORT", "MODERATION", "DISPUTE").contains(category))
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid support category");
    return saveCase(
        user.getId(),
        category,
        bounded(body.get("subject"), 160, true),
        bounded(body.get("reference"), 200, false),
        bounded(body.get("description"), 4000, true),
        support.verify(user.getId(), body.get("reference_type"), body.get("reference_id"),
            body.get("reported_user_id")));
  }

  @PostMapping("/support-cases/{id}/appeal")
  @Transactional
  public Map<String, String> appeal(
      @AuthenticationPrincipal User user, @PathVariable UUID id,
      @RequestBody Map<String, String> body) {
    security.limit(user.getId());
    support.appeal(user.getId(), id, bounded(body.get("reason"), 2000, true));
    security.audit(user.getId(), "CASE_APPEALED", id.toString(), "");
    return Map.of("status", "OPEN");
  }

  @PostMapping("/deletion-request")
  @Transactional
  public Map<String, Object> deletion(
      @AuthenticationPrincipal User user, @RequestBody Map<String, String> body) {
    User account = security.confirmPassword(user.getId(), body.get("password"));
    security.verifyLogin(user.getId(), body.get("code"));
    if (!"DELETE".equals(body.get("confirmation")))
      throw new ResponseStatusException(
          HttpStatus.BAD_REQUEST, "Type DELETE to confirm your request");
    if ("ROLE_ADMIN".equals(account.getRole()))
      throw new ResponseStatusException(
          HttpStatus.CONFLICT,
          "Transfer administrator responsibilities before requesting account deletion");
    deletion.requireCompletedClubHandover(user.getId());
    var existing =
        db.queryForList(
            "SELECT id,status FROM auth_schema.support_cases WHERE user_id=? AND"
                + " category='ACCOUNT_DELETION' AND status IN ('OPEN','IN_REVIEW')",
            user.getId());
    if (!existing.isEmpty()) return existing.get(0);
    return saveCase(
        user.getId(),
        "ACCOUNT_DELETION",
        "Account deletion request",
        user.getId().toString(),
        "The account owner requested deletion. Review active bookings, disputes and records"
            + " requiring retention before removing account data.",
        new SupportCaseService.Link(null, null, null));
  }

  private Map<String, Object> saveCase(
      UUID user, String category, String subject, String reference, String description,
      SupportCaseService.Link link) {
    UUID id = UUID.randomUUID();
    db.update(
        "INSERT INTO auth_schema.support_cases(id,user_id,category,subject,reference,description,"
            + "reference_type,reference_id,reported_user_id) VALUES(?,?,?,?,?,?,?,?,?)",
        id,
        user,
        category,
        subject,
        reference,
        description,
        link.type(),
        link.id(),
        link.other());
    security.audit(user, "CASE_OPENED", id.toString(), category);
    return Map.of("id", id, "status", "OPEN");
  }

  public static String bounded(String value, int max, boolean required) {
    String text = Objects.requireNonNullElse(value, "").trim();
    if (text.length() > max || text.indexOf(0) >= 0 || (required && text.isEmpty()))
      throw new ResponseStatusException(
          HttpStatus.BAD_REQUEST, "Required text is missing or too long");
    return text;
  }
}
