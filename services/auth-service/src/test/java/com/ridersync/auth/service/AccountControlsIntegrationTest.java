package com.ridersync.auth.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.ridersync.auth.AbstractIntegrationTest;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.UserRepository;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.security.crypto.password.PasswordEncoder;

class AccountControlsIntegrationTest extends AbstractIntegrationTest {
  @Autowired TestRestTemplate http;
  @Autowired UserRepository users;
  @Autowired PasswordEncoder passwords;

  User user(String role) {
    return users.save(
        User.builder()
            .email(UUID.randomUUID() + "@example.com")
            .fullName("Security Rider")
            .hashedPassword(passwords.encode("Original123!"))
            .isVerified(true)
            .role(role)
            .build());
  }

  ResponseEntity<Map> call(HttpMethod method, String path, String token, Object body) {
    var headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    if (token != null) headers.setBearerAuth(token);
    http.getRestTemplate()
        .setRequestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory());
    return http.exchange(path, method, new HttpEntity<>(body, headers), Map.class);
  }

  Map login(User user) {
    var response =
        call(
            HttpMethod.POST,
            "/api/v1/auth/login",
            null,
            Map.of("email", user.getEmail(), "password", "Original123!"));
    assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    return response.getBody();
  }

  List<Map> list(String path, String token) {
    var headers = new HttpHeaders();
    headers.setBearerAuth(token);
    return http.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), List.class).getBody();
  }

  @Test
  void sessionsArePrivateStableAcrossRotationAndRevocable() {
    var one = user("ROLE_USER");
    var two = user("ROLE_USER");
    var auth = login(one);
    String token = (String) auth.get("access_token");
    var initial = list("/api/v1/users/me/sessions", token);
    assertThat(initial).hasSize(1);
    assertThat(initial.get(0)).doesNotContainKeys("token", "refresh_token");
    String id = initial.get(0).get("id").toString();
    var rotated =
        call(
            HttpMethod.POST,
            "/api/v1/auth/refresh",
            null,
            Map.of("refresh_token", auth.get("refresh_token")));
    assertThat(rotated.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(list("/api/v1/users/me/sessions", token).get(0).get("id")).isEqualTo(id);
    String other = (String) login(two).get("access_token");
    assertThat(
            call(HttpMethod.DELETE, "/api/v1/users/me/sessions/" + id, other, null).getStatusCode())
        .isEqualTo(HttpStatus.NOT_FOUND);
    assertThat(
            call(HttpMethod.DELETE, "/api/v1/users/me/sessions/" + id, token, null).getStatusCode())
        .isEqualTo(HttpStatus.OK);
    assertThat(
            call(
                    HttpMethod.POST,
                    "/api/v1/auth/refresh",
                    null,
                    Map.of("refresh_token", rotated.getBody().get("refresh_token")))
                .getStatusCode())
        .isEqualTo(HttpStatus.UNAUTHORIZED);
    assertThat(list("/api/v1/users/me/security-events", token))
        .anyMatch(e -> "SIGN_IN".equals(e.get("action")));
  }

  @Test
  void authenticatorRequiresProofAndRecoveryCodesAreSingleUse() {
    var owner = user("ROLE_ADMIN");
    var auth = login(owner);
    String token = (String) auth.get("access_token");
    String base = "/api/v1/users/me/mfa/";
    assertThat(
            call(HttpMethod.POST, base + "setup", token, Map.of("password", "wrong"))
                .getStatusCode())
        .isEqualTo(HttpStatus.BAD_REQUEST);
    var setup = call(HttpMethod.POST, base + "setup", token, Map.of("password", "Original123!"));
    String secret = (String) setup.getBody().get("secret");
    String code =
        AccountSecurityService.totp(
            AccountSecurityService.unbase32(secret),
            java.time.Instant.now().getEpochSecond() / 30,
            6);
    var enabled =
        call(
            HttpMethod.POST,
            base + "enable",
            token,
            Map.of("password", "Original123!", "code", code));
    assertThat(enabled.getStatusCode()).isEqualTo(HttpStatus.OK);
    var codes = (List<String>) enabled.getBody().get("recovery_codes");
    assertThat(codes).hasSize(10);
    assertThat(
            call(
                    HttpMethod.POST,
                    "/api/v1/auth/login",
                    null,
                    Map.of("email", owner.getEmail(), "password", "Original123!"))
                .getStatusCode())
        .isEqualTo(HttpStatus.FORBIDDEN);
    var recovery =
        Map.of("email", owner.getEmail(), "password", "Original123!", "code", codes.get(0));
    assertThat(call(HttpMethod.POST, "/api/v1/auth/login", null, recovery).getStatusCode())
        .isEqualTo(HttpStatus.OK);
    assertThat(call(HttpMethod.POST, "/api/v1/auth/login", null, recovery).getStatusCode())
        .isEqualTo(HttpStatus.FORBIDDEN);
    assertThat(
            call(
                    HttpMethod.POST,
                    "/api/v1/users/me/export",
                    token,
                    Map.of("password", "Original123!"))
                .getStatusCode())
        .isEqualTo(HttpStatus.FORBIDDEN);
  }

  @Test
  void supportCasesAndExportsEnforceOwnershipAndAdminRole() {
    var owner = user("ROLE_USER");
    var other = user("ROLE_USER");
    var admin = user("ROLE_ADMIN");
    String token = (String) login(owner).get("access_token"),
        otherToken = (String) login(other).get("access_token"),
        adminToken = (String) login(admin).get("access_token");
    var created =
        call(
            HttpMethod.POST,
            "/api/v1/users/me/support-cases",
            token,
            Map.of(
                "category",
                "DISPUTE",
                "subject",
                "Incorrect return charge",
                "reference",
                "booking-one",
                "description",
                "Please review the recorded return condition."));
    assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
    String id = created.getBody().get("id").toString();
    assertThat(list("/api/v1/users/me/support-cases", otherToken)).isEmpty();
    assertThat(call(HttpMethod.GET, "/api/v1/admin/operations/cases", token, null).getStatusCode())
        .isEqualTo(HttpStatus.FORBIDDEN);
    assertThat(
            call(
                    HttpMethod.PATCH,
                    "/api/v1/admin/operations/cases/" + id,
                    adminToken,
                    Map.of("status", "IN_REVIEW", "resolution", "Contacted agency for evidence"))
                .getStatusCode())
        .isEqualTo(HttpStatus.OK);
    assertThat(list("/api/v1/users/me/support-cases", token).get(0).get("status"))
        .isEqualTo("IN_REVIEW");
    var exported =
        call(HttpMethod.POST, "/api/v1/users/me/export", token, Map.of("password", "Original123!"));
    assertThat(exported.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(exported.getBody().toString())
        .doesNotContain("hashed_password", "refresh_token", "recovery_hashes");
    assertThat(
            call(
                    HttpMethod.POST,
                    "/api/v1/users/me/deletion-request",
                    token,
                    Map.of("password", "Original123!", "confirmation", "DELETE"))
                .getStatusCode())
        .isEqualTo(HttpStatus.OK);
  }
}
