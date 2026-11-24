package com.ridersync.auth;

import com.ridersync.auth.dto.AuthDto;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SuppressWarnings("null")
public class AuthServiceE2ETest extends AbstractIntegrationTest {

    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private JdbcTemplate db;

    @Test
    public void testRegistrationAndLoginFlow() {
        // 1. Register a new user (Returns MessageResponse)
        String email = "john.doe-" + UUID.randomUUID() + "@example.com";
        AuthDto.RegisterRequest registerRequest = new AuthDto.RegisterRequest(email, "password123", "John Doe", "9876543210");
        ResponseEntity<AuthDto.MessageResponse> regResponse = restTemplate.postForEntity("/api/v1/auth/register", registerRequest, AuthDto.MessageResponse.class);
        
        assertThat(regResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(regResponse.getBody()).isNotNull();
        assertThat(regResponse.getBody().getMessage()).contains("OTP");

        // 2. Fetch the OTP for this registration from the shared outbox.
        String otp = db.queryForObject("""
                SELECT payload::jsonb->>'otp' FROM auth_schema.outbox_events
                WHERE topic = 'otp.requested' AND payload::jsonb->>'email' = ?
                """, String.class, email);
        assertThat(otp).matches("[0-9]{6}");

        // 3. Verify OTP (Returns AuthResponse)
        AuthDto.VerifyOtpRequest verifyRequest = new AuthDto.VerifyOtpRequest(email, otp);
        ResponseEntity<AuthDto.AuthResponse> verifyResponse = restTemplate.postForEntity("/api/v1/auth/verify-otp", verifyRequest, AuthDto.AuthResponse.class);

        assertThat(verifyResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(verifyResponse.getBody()).isNotNull();
        assertThat(verifyResponse.getBody().getAccessToken()).isNotEmpty();
        assertThat(verifyResponse.getBody().getRefreshToken()).isNotEmpty();
        assertThat(verifyResponse.getBody().getUser().getPhoneNumber()).isEqualTo("+919876543210");

        // 4. Login with the same user
        AuthDto.LoginRequest loginRequest = new AuthDto.LoginRequest(email, "password123");
        ResponseEntity<AuthDto.AuthResponse> loginResponse = restTemplate.postForEntity("/api/v1/auth/login", loginRequest, AuthDto.AuthResponse.class);
        
        assertThat(loginResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(loginResponse.getBody()).isNotNull();
        assertThat(loginResponse.getBody().getAccessToken()).isNotEmpty();
        
        // 5. Test Logout (Blacklisting)
        // This requires setting up the Authorization header, but testing the happy path is a good start.
    }
}
