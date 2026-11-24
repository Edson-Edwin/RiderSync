package com.ridersync.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.repository.OtpTokenRepository;
import com.ridersync.auth.repository.OutboxEventRepository;
import com.ridersync.auth.service.AuthService;
import java.time.ZonedDateTime;
import java.util.Comparator;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

class RegistrationRecoveryIntegrationTest extends AbstractIntegrationTest {
    @Autowired AuthService auth;
    @Autowired OtpTokenRepository tokens;
    @Autowired OutboxEventRepository outbox;
    @Autowired StringRedisTemplate redis;
    @Autowired PlatformTransactionManager transactions;
    @Autowired ObjectMapper json;
    @Autowired com.ridersync.auth.repository.UserRepository users;
    @Autowired org.springframework.security.crypto.password.PasswordEncoder passwords;

    private String register() {
        String email = "recovery-" + UUID.randomUUID() + "@example.com";
        auth.register(new AuthDto.RegisterRequest(email, "test-password-123", "Rider \"Test\"", "9876543210"), "test", "test");
        return email;
    }

    private String latestCode(String email) throws Exception {
        var event = outbox.findAll().stream().filter(e -> e.getTopic().equals("otp.requested"))
                .filter(e -> e.getPayload().contains(email)).max(Comparator.comparing(e -> e.getCreatedAt())).orElseThrow();
        return json.readTree(event.getPayload()).path("otp").asText();
    }

    @Test
    void unicodeNameSurvivesPendingRegistrationAndOtpVerification() throws Exception {
        String email = "unicode-" + UUID.randomUUID() + "@example.com";
        String name = "അനു  D’Souza";
        auth.register(new AuthDto.RegisterRequest(email, "test-password-123", " \u00A0" + name + " ", null), "test", "test");
        assertThat(json.readTree(tokens.findByEmail(email).orElseThrow().getPendingRegistration())
                .path("full_name").asText()).isEqualTo(name);
        var registered = auth.verifyOtp(email, latestCode(email), "test", "test");
        assertThat(registered.getUser().getFullName()).isEqualTo(name);
        assertThat(users.findByEmail(email).orElseThrow().getFullName()).isEqualTo(name);
    }

    @Test
    void resendAfterRedisSessionLossAndExpiredCodeCanFinishRegistration() throws Exception {
        String email = register();
        redis.delete("pending_user:" + email);
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            var token = tokens.findByEmail(email).orElseThrow();
            token.renew(token.getHashedOtp(), ZonedDateTime.now().minusMinutes(1), token.getPendingRegistration());
            tokens.save(token);
        });
        auth.resendOtp(email);
        String code = latestCode(email);
        var result = auth.verifyOtp(email, code, "test", "test");
        assertThat(result.getAccessToken()).isNotBlank();
        assertThat(auth.login(new AuthDto.LoginRequest(email, "test-password-123"), "test", "test").getAccessToken()).isNotBlank();
        assertThat(tokens.findByEmail(email)).isEmpty();
        assertThatThrownBy(() -> auth.verifyOtp(email, code, "test", "test")).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> auth.resendOtp(email)).isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void failedAttemptsPersistAndLockTheChallengeUntilResend() throws Exception {
        String email = register();
        String code = latestCode(email);
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(() -> auth.verifyOtp(email, "000000", "test", "test"))
                    .isInstanceOf(ResponseStatusException.class);
        }
        assertThat(tokens.findByEmail(email).orElseThrow().getFailedAttempts()).isEqualTo(5);
        try {
            auth.verifyOtp(email, code, "test", "test");
            fail("Locked challenge accepted");
        } catch (ResponseStatusException error) {
            assertThat(error.getStatusCode().value()).isEqualTo(429);
        }
        auth.resendOtp(email);
        assertThat(auth.verifyOtp(email, latestCode(email), "test", "test").getAccessToken()).isNotBlank();
    }

    @Test
    void concurrentVerificationConsumesCodeExactlyOnce() throws Exception {
        String email = register();
        String code = latestCode(email);
        try (var executor = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> verify = () -> {
                try { auth.verifyOtp(email, code, "test", "test"); return 200; }
                catch (ResponseStatusException error) { return error.getStatusCode().value(); }
            };
            var results = executor.invokeAll(java.util.List.of(verify, verify));
            assertThat(java.util.List.of(results.get(0).get(), results.get(1).get())).containsExactlyInAnyOrder(200, 400);
        }
    }

    @Test
    void repeatedRegistrationKeepsOnlyOneChallenge() {
        String email = register();
        auth.register(new AuthDto.RegisterRequest(email, "replacement-password", "Latest Rider", "9876543210"), "test", "test");
        assertThat(tokens.findAll().stream().filter(t -> t.getEmail().equals(email)).count()).isEqualTo(1);
    }

    @Test
    void legacyUnverifiedUserCannotBypassOtpThroughLogin() {
        String email = "unverified-" + UUID.randomUUID() + "@example.com";
        users.save(com.ridersync.auth.domain.User.builder().email(email).fullName("Unverified Rider")
                .hashedPassword(passwords.encode("test-password")).isActive(true).isVerified(false).build());
        try {
            auth.login(new AuthDto.LoginRequest(email, "test-password"), "test", "test");
            fail("Unverified user received a session");
        } catch (ResponseStatusException error) {
            assertThat(error.getStatusCode().value()).isEqualTo(403);
        }
    }
}
