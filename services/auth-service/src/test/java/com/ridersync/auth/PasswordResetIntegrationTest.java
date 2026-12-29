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
import org.springframework.boot.test.web.client.TestRestTemplate;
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
