package com.ridersync.auth.service;

import com.ridersync.auth.domain.PasswordResetToken;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.domain.RefreshToken;
import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.RefreshTokenRepository;
import com.ridersync.auth.repository.OutboxEventRepository;
import com.ridersync.auth.repository.PasswordResetTokenRepository;
import com.ridersync.auth.repository.UserRepository;
import com.ridersync.auth.security.JwtTokenProvider;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.ZonedDateTime;
import java.util.UUID;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordResetTokenRepository resetTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenProvider tokenProvider;
    private final RefreshTokenRepository refreshTokenRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final TokenBlacklistService tokenBlacklistService;

    public AuthService(UserRepository userRepository, PasswordResetTokenRepository resetTokenRepository, PasswordEncoder passwordEncoder, JwtTokenProvider tokenProvider, RefreshTokenRepository refreshTokenRepository, OutboxEventRepository outboxEventRepository, TokenBlacklistService tokenBlacklistService) {
        this.userRepository = userRepository;
        this.resetTokenRepository = resetTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.tokenProvider = tokenProvider;
        this.refreshTokenRepository = refreshTokenRepository;
        this.outboxEventRepository = outboxEventRepository;
        this.tokenBlacklistService = tokenBlacklistService;
    }

    @Transactional
    public AuthDto.AuthResponse register(AuthDto.RegisterRequest request, String ipAddress, String userAgent) {
        if (userRepository.existsByEmail(request.getEmail())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email already registered");
        }

        User user = User.builder()
                .email(request.getEmail())
                .hashedPassword(passwordEncoder.encode(request.getPassword()))
                .fullName(request.getFullName())
                .phoneNumber(request.getPhoneNumber())
                .isActive(true)
                .isVerified(false)
                .build();

        user = userRepository.save(user);
        
        OutboxEvent outboxEvent = new OutboxEvent("user.created", "{\"userId\":\"" + user.getId() + "\",\"email\":\"" + user.getEmail() + "\",\"fullName\":\"" + user.getFullName() + "\"}");
        outboxEventRepository.save(outboxEvent);
        
        String token = tokenProvider.generateToken(user.getId(), user.getEmail(), user.getRole());
        String refreshToken = UUID.randomUUID().toString();
        refreshTokenRepository.save(new RefreshToken(refreshToken, user.getId(), ZonedDateTime.now().plusDays(30), ipAddress, userAgent));

        return AuthDto.AuthResponse.builder()
                .accessToken(token)
                .refreshToken(refreshToken)
                .tokenType("bearer")
                .user(mapToUserResponse(user))
                .build();
    }

    public AuthDto.AuthResponse login(AuthDto.LoginRequest request, String ipAddress, String userAgent) {
        User user = userRepository.findByEmail(request.getEmail())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid credentials"));

        if (!passwordEncoder.matches(request.getPassword(), user.getHashedPassword())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid credentials");
        }

        if (!Boolean.TRUE.equals(user.getIsActive())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account is disabled");
        }

        String token = tokenProvider.generateToken(user.getId(), user.getEmail(), user.getRole());
        String refreshToken = UUID.randomUUID().toString();
        refreshTokenRepository.save(new RefreshToken(refreshToken, user.getId(), ZonedDateTime.now().plusDays(30), ipAddress, userAgent));

        return AuthDto.AuthResponse.builder()
                .accessToken(token)
                .refreshToken(refreshToken)
                .tokenType("bearer")
                .user(mapToUserResponse(user))
                .build();
    }

    public AuthDto.TokenResponse tokenFormLogin(String username, String password) {
        AuthDto.LoginRequest request = new AuthDto.LoginRequest(username, password);
        AuthDto.AuthResponse response = login(request, "unknown", "unknown");
        return AuthDto.TokenResponse.builder()
                .access_token(response.getAccessToken())
                .token_type("bearer")
                .build();
    }

    @Transactional
    public String createPasswordResetToken(String email) {
        User user = userRepository.findByEmail(email).orElse(null);
        if (user == null) {
            return UUID.randomUUID().toString();
        }

        String token = UUID.randomUUID().toString();
        PasswordResetToken resetToken = PasswordResetToken.builder()
                .userId(user.getId())
                .token(token)
                .expiresAt(ZonedDateTime.now().plusHours(1))
                .used(false)
                .build();

        resetTokenRepository.save(resetToken);

        // FAANG Standard: Save event to the Transactional Outbox for guaranteed email delivery
        OutboxEvent outboxEvent = new OutboxEvent(
                "password.reset.requested",
                String.format("{\"email\":\"%s\",\"resetToken\":\"%s\",\"fullName\":\"%s\"}", user.getEmail(), token, user.getFullName())
        );
        outboxEventRepository.save(outboxEvent);

        return token;
    }

    @Transactional
    public void confirmPasswordReset(String token, String newPassword) {
        PasswordResetToken resetToken = resetTokenRepository.findByToken(token)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid reset token"));

        if (Boolean.TRUE.equals(resetToken.getUsed()) || resetToken.getExpiresAt().isBefore(ZonedDateTime.now())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expired or already used token");
        }

        User user = userRepository.findById(resetToken.getUserId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        user.changePassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);

        resetToken.setUsed(true);
        resetTokenRepository.save(resetToken);
    }

    @Transactional
    public AuthDto.AuthResponse refreshToken(AuthDto.RefreshTokenRequest request, String ipAddress, String userAgent) {
        RefreshToken refreshToken = refreshTokenRepository.findByToken(request.getRefreshToken())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid refresh token"));

        if (refreshToken.getExpiresAt().isBefore(ZonedDateTime.now())) {
            refreshTokenRepository.delete(refreshToken);
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Refresh token expired");
        }

        User user = userRepository.findById(refreshToken.getUserId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "User not found"));

        if (!Boolean.TRUE.equals(user.getIsActive())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account is disabled");
        }

        // Device Fingerprinting Check
        if (refreshToken.getIpAddress() != null && !refreshToken.getIpAddress().equals(ipAddress)) {
            // Log security warning: Potential token hijack from different IP
            // In a strict environment, we could throw an exception here.
        }

        // Rotate token
        refreshTokenRepository.delete(refreshToken);
        String newRefreshToken = UUID.randomUUID().toString();
        refreshTokenRepository.save(new RefreshToken(newRefreshToken, user.getId(), ZonedDateTime.now().plusDays(30), ipAddress, userAgent));

        String token = tokenProvider.generateToken(user.getId(), user.getEmail(), user.getRole());

        return AuthDto.AuthResponse.builder()
                .accessToken(token)
                .refreshToken(newRefreshToken)
                .tokenType("bearer")
                .user(mapToUserResponse(user))
                .build();
    }

    public void logout(String accessToken) {
        long remainingTime = tokenProvider.getRemainingExpirationMs(accessToken);
        tokenBlacklistService.blacklistToken(accessToken, remainingTime);
    }

    public AuthDto.UserResponse mapToUserResponse(User user) {
        return AuthDto.UserResponse.builder()
                .id(user.getId())
                .email(user.getEmail())
                .fullName(user.getFullName())
                .phoneNumber(user.getPhoneNumber())
                .avatarUrl(user.getAvatarUrl())
                .isActive(user.getIsActive())
                .isVerified(user.getIsVerified())
                .role(user.getRole())
                .build();
    }

    public User getUserById(UUID id) {
        return userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }
}
