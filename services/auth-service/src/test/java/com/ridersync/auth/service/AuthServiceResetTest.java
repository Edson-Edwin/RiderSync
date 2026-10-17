package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.domain.PasswordResetToken;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.OutboxEventRepository;
import com.ridersync.auth.repository.PasswordResetTokenRepository;
import com.ridersync.auth.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.server.ResponseStatusException;

import java.time.ZonedDateTime;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@SuppressWarnings("null")
class AuthServiceResetTest {

    @Mock
    private com.ridersync.auth.repository.RefreshTokenRepository refreshTokenRepository;

    @Mock
    private UserRepository userRepository;

    @Mock
    private PasswordResetTokenRepository resetTokenRepository;

    @Mock
    private OutboxEventRepository outboxEventRepository;

    @Mock
    private PasswordEncoder passwordEncoder;

    @org.mockito.Spy
    private com.fasterxml.jackson.databind.ObjectMapper objectMapper = new com.fasterxml.jackson.databind.ObjectMapper();

    @InjectMocks
    private AuthService authService;

    private User testUser;
    private final String EMAIL = "test@example.com";

    @BeforeEach
    void setUp() {
        testUser = User.builder()
                .id(UUID.randomUUID())
                .email(EMAIL)
                .fullName("Test User")
                .isActive(true)
                .build();
    }

    @Test
    @DisplayName("Should create token and outbox event when user exists")
    void testCreatePasswordResetToken_UserExists() {
        when(userRepository.findByEmail(EMAIL)).thenReturn(Optional.of(testUser));

        authService.createPasswordResetToken(EMAIL);

        // Verify token saved
        ArgumentCaptor<PasswordResetToken> tokenCaptor = ArgumentCaptor.forClass(PasswordResetToken.class);
        verify(resetTokenRepository).save(tokenCaptor.capture());
        PasswordResetToken savedToken = tokenCaptor.getValue();

        assertThat(savedToken.getUserId()).isEqualTo(testUser.getId());
        assertThat(savedToken.getToken()).isNotBlank();
        assertThat(savedToken.getUsed()).isFalse();
        assertThat(savedToken.getExpiresAt()).isAfter(ZonedDateTime.now());

        // Verify outbox event
        ArgumentCaptor<OutboxEvent> eventCaptor = ArgumentCaptor.forClass(OutboxEvent.class);
        verify(outboxEventRepository).save(eventCaptor.capture());
        OutboxEvent savedEvent = eventCaptor.getValue();

        assertThat(savedEvent.getTopic()).isEqualTo("password.reset.requested");
        assertThat(savedEvent.getPayload()).contains(savedToken.getToken());
        assertThat(savedEvent.getPayload()).contains(EMAIL);
        assertThat(savedEvent.getPayload()).contains(savedToken.getExpiresAt().toInstant().toString());
    }

    @Test
    @DisplayName("Should not create token or leak info when user does not exist")
    void testCreatePasswordResetToken_UserDoesNotExist() {
        when(userRepository.findByEmail("unknown@example.com")).thenReturn(Optional.empty());

        authService.createPasswordResetToken("unknown@example.com");

        verify(resetTokenRepository, never()).save(any());
        verify(outboxEventRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should confirm reset successfully with valid token")
    void testConfirmPasswordReset_ValidToken() {
        PasswordResetToken token = PasswordResetToken.builder()
                .userId(testUser.getId())
                .token("valid-token")
                .expiresAt(ZonedDateTime.now().plusHours(1))
                .used(false)
                .build();

        when(resetTokenRepository.findByToken("valid-token")).thenReturn(Optional.of(token));
        when(userRepository.findForUpdate(testUser.getId())).thenReturn(Optional.of(testUser));
        when(passwordEncoder.encode("new-password")).thenReturn("hashed-new-password");

        authService.confirmPasswordReset("valid-token", "new-password");

        assertThat(testUser.getHashedPassword()).isEqualTo("hashed-new-password");
        assertThat(token.getUsed()).isTrue();

        verify(userRepository).save(testUser);
        verify(refreshTokenRepository).deleteByUserId(testUser.getId());
        verify(resetTokenRepository).save(token);
    }

    @Test
    @DisplayName("Should fail confirm reset if token is expired")
    void testConfirmPasswordReset_ExpiredToken() {
        PasswordResetToken token = PasswordResetToken.builder()
                .userId(testUser.getId())
                .token("expired-token")
                .expiresAt(ZonedDateTime.now().minusMinutes(5)) // Expired
                .used(false)
                .build();

        when(resetTokenRepository.findByToken("expired-token")).thenReturn(Optional.of(token));

        ResponseStatusException exception = assertThrows(ResponseStatusException.class, 
            () -> authService.confirmPasswordReset("expired-token", "new-password"));

        assertThat(exception.getMessage()).contains("Expired or already used token");
        verify(userRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should fail confirm reset if token is already used")
    void testConfirmPasswordReset_UsedToken() {
        PasswordResetToken token = PasswordResetToken.builder()
                .userId(testUser.getId())
                .token("used-token")
                .expiresAt(ZonedDateTime.now().plusHours(1))
                .used(true) // Already used
                .build();

        when(resetTokenRepository.findByToken("used-token")).thenReturn(Optional.of(token));

        ResponseStatusException exception = assertThrows(ResponseStatusException.class, 
            () -> authService.confirmPasswordReset("used-token", "new-password"));

        assertThat(exception.getMessage()).contains("Expired or already used token");
        verify(userRepository, never()).save(any());
    }
}
