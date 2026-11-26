package com.ridersync.auth;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.repository.OutboxEventRepository;
import com.ridersync.auth.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@SuppressWarnings({"null", "unchecked", "rawtypes"})
public class PasswordResetIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private OutboxEventRepository outboxEventRepository;

    private User testUser;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate db;
    @Autowired private com.ridersync.auth.security.JwtTokenProvider tokens;

    @Test void sessionIdentityIsMinimalAndRevocationAndDisablementTakeEffectImmediately() {
        var jwt=tokens.generateToken(testUser.getId(),testUser.getEmail(),"ROLE_USER");
        var headers=new org.springframework.http.HttpHeaders(); headers.setBearerAuth(jwt);
        var request=new org.springframework.http.HttpEntity<>(headers);
        String path="/api/v1/auth/session-identity";
        assertThat(restTemplate.getForEntity(path,Map.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var active=restTemplate.exchange(path,org.springframework.http.HttpMethod.GET,request,Map.class);
        assertThat(active.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(active.getBody()).containsOnlyKeys("user_id","role").containsEntry("user_id",testUser.getId().toString());
        testUser.setIsActive(false); userRepository.save(testUser);
        assertThat(restTemplate.exchange(path,org.springframework.http.HttpMethod.GET,request,Map.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        testUser.setIsActive(true); userRepository.save(testUser);
        restTemplate.exchange("/api/v1/auth/logout",org.springframework.http.HttpMethod.POST,request,Map.class);
        assertThat(restTemplate.exchange(path,org.springframework.http.HttpMethod.GET,request,Map.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test void adminUsersSeekByIdAcrossAnInsertionAndDeletedBoundary() {
        testUser.setRole("ROLE_ADMIN"); userRepository.save(testUser);
        var headers=new org.springframework.http.HttpHeaders();
        headers.setBearerAuth(tokens.generateToken(testUser.getId(),testUser.getEmail(),"ROLE_ADMIN"));
        var request=new org.springframework.http.HttpEntity<>(headers);
        String prefix="00000000-0000-0000-0000-00000000000";
        for(int i=2;i<=4;i++) db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?::uuid,?,?)",
                prefix+i,"fixture"+i+"@example.invalid","fixture");
        String users="/api/v1/admin/users?size=2&after=";
        var page=restTemplate.exchange(users+prefix+1,org.springframework.http.HttpMethod.GET,request,List.class).getBody();
        assertThat(((Map)page.get(0)).get("id")).isEqualTo(prefix+2);
        assertThat(((Map)page.get(1)).get("id")).isEqualTo(prefix+3);
        db.update("DELETE FROM auth_schema.users WHERE id=?::uuid",prefix+3);
        db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?::uuid,?,?)",prefix+1,"older@example.invalid","fixture");
        var next=restTemplate.exchange(users+prefix+3,org.springframework.http.HttpMethod.GET,request,List.class).getBody();
        assertThat(((Map)next.get(0)).get("id")).isEqualTo(prefix+4);
    }

    @Test void credentialDeliveryScrubsAcknowledgedExpiredAndStaleConcurrentPayloads() {
        var fresh=outboxEventRepository.saveAndFlush(new OutboxEvent("otp.requested","synthetic credential"));
        var stale=outboxEventRepository.findById(fresh.getId()).orElseThrow();
        assertThat(outboxEventRepository.discardExpiredCredentials()).isZero();
        fresh.setPublished(true); outboxEventRepository.saveAndFlush(fresh);
        stale.incrementErrorCount("failed"); outboxEventRepository.saveAndFlush(stale);
        var acknowledged=outboxEventRepository.findById(fresh.getId()).orElseThrow();
        assertThat(acknowledged.getPayload()).isEqualTo("{}"); assertThat(acknowledged.getPublished()).isTrue();
        var expired=outboxEventRepository.saveAndFlush(new OutboxEvent("password.reset.requested","synthetic reset credential"));
        db.update("UPDATE auth_schema.outbox_events SET created_at=now()-interval '2 hours' WHERE id=?",expired.getId());
        assertThat(outboxEventRepository.discardExpiredCredentials()).isEqualTo(1);
        assertThat(outboxEventRepository.findById(expired.getId()).orElseThrow().getPayload()).isEqualTo("{}");
    }

    @BeforeEach
    void setUp() {
        testUser = User.builder()
                .email("test.reset@example.com")
                .hashedPassword("secret123")
                .fullName("Test Reset User")
                .isActive(true)
                .build();
        userRepository.save(testUser);
        outboxEventRepository.deleteAll(); // Clean state
    }

    @AfterEach
    void tearDown() {
        userRepository.deleteAll();
        outboxEventRepository.deleteAll();
    }

    @Test
    @DisplayName("SECURITY REGRESSION: Password reset response must not leak token")
    void testPasswordResetRequestDoesNotLeakToken() {
        AuthDto.PasswordResetRequest request = new AuthDto.PasswordResetRequest("test.reset@example.com");

        ResponseEntity<Map> response = restTemplate.postForEntity(
                "/api/v1/auth/password-reset-request",
                request,
                Map.class
        );

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        
        Map<String, String> body = response.getBody();
        assertThat(body).isNotNull();
        assertThat(body.get("message")).contains("If this email is registered");
        
        // SECURITY ASSERTION: Token must not exist in response keys or values
        assertThat(body.containsKey("token")).isFalse();
        assertThat(body.values().toString()).doesNotContain("token");
        assertThat(body.values().toString()).doesNotMatch(".*[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}.*"); // No UUIDs

        // Verify that the token was properly saved in the outbox
        List<OutboxEvent> outboxEvents = outboxEventRepository.findAll();
        assertThat(outboxEvents).hasSize(1);
        OutboxEvent event = outboxEvents.get(0);
        assertThat(event.getTopic()).isEqualTo("password.reset.requested");
        assertThat(event.getPayload()).contains("resetToken");
        assertThat(event.getPayload()).contains("test.reset@example.com");
    }
}
