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
import com.ridersync.auth.repository.OtpTokenRepository;
import com.ridersync.auth.domain.OtpToken;
import java.security.SecureRandom;
import com.ridersync.auth.security.JwtTokenProvider;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.ZonedDateTime;
import java.util.UUID;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.redis.core.StringRedisTemplate;
import java.time.Duration;

@Service
@SuppressWarnings("null")
public class AuthService {

    private final UserRepository userRepository;
    private final PasswordResetTokenRepository resetTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtTokenProvider tokenProvider;
    private final RefreshTokenRepository refreshTokenRepository;
    private final OutboxEventRepository outboxEventRepository;
    private final TokenBlacklistService tokenBlacklistService;
    private final OtpTokenRepository otpTokenRepository;
    private final StringRedisTemplate redisTemplate;
    private final ObjectMapper objectMapper;
    private final SecureRandom secureRandom = new SecureRandom();
    
    private static final String PENDING_USER_PREFIX = "pending_user:";

    public AuthService(UserRepository userRepository, PasswordResetTokenRepository resetTokenRepository, PasswordEncoder passwordEncoder, JwtTokenProvider tokenProvider, RefreshTokenRepository refreshTokenRepository, OutboxEventRepository outboxEventRepository, TokenBlacklistService tokenBlacklistService, OtpTokenRepository otpTokenRepository, StringRedisTemplate redisTemplate, ObjectMapper objectMapper) {
        this.userRepository = userRepository;
        this.resetTokenRepository = resetTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.tokenProvider = tokenProvider;
        this.refreshTokenRepository = refreshTokenRepository;
        this.outboxEventRepository = outboxEventRepository;
        this.tokenBlacklistService = tokenBlacklistService;
        this.otpTokenRepository = otpTokenRepository;
        this.redisTemplate = redisTemplate;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public AuthDto.MessageResponse register(AuthDto.RegisterRequest request, String ipAddress, String userAgent) {
        PasswordPolicy.validate(request.getPassword());
        request.setFullName(PersonName.required(request.getFullName()));
        request.setPhoneNumber(PhoneNumbers.optional(request.getPhoneNumber()));
        otpTokenRepository.lockEmail(request.getEmail());
        if (userRepository.existsByEmail(request.getEmail())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email already registered");
        }

        final String encodedPassword;
        final String pendingUserJson;
        try {
            encodedPassword = passwordEncoder.encode(request.getPassword());
            request.setPassword(encodedPassword);
            pendingUserJson = objectMapper.writeValueAsString(request);
        } catch (Exception e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Error processing registration");
        }

        // Generate and save OTP inside the DB transaction
        OtpToken challenge = otpTokenRepository.findByEmail(request.getEmail())
                .orElseGet(() -> new OtpToken(request.getEmail(), "", ZonedDateTime.now()));
        String rawOtp = generateOtp();
        String hashedOtp = passwordEncoder.encode(rawOtp);
        ZonedDateTime otpExpiresAt = ZonedDateTime.now().plusMinutes(10);
        challenge.renew(hashedOtp, otpExpiresAt, pendingUserJson);
        otpTokenRepository.save(challenge);

        // Outbox event for email notification (written to DB — safe under the same transaction)
        OutboxEvent otpEvent = new OutboxEvent("otp.requested", emailPayload(request.getEmail(), "otp", rawOtp, otpExpiresAt));
        outboxEventRepository.save(otpEvent);

        return new AuthDto.MessageResponse("Registration pending. Your OTP email is queued for delivery. Enter the code when it arrives.");
    }

    @Transactional(noRollbackFor = OtpRejectedException.class)
    public AuthDto.AuthResponse verifyOtp(String email, String rawOtp, String ipAddress, String userAgent) {
        otpTokenRepository.lockEmail(email);
        OtpToken token = otpTokenRepository.findByEmail(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "No pending OTP verification found for this email."));

        if (token.isExpired()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "OTP has expired. Please request a new one.");
        }

        if (token.getFailedAttempts() >= 5) {
            throw new OtpRejectedException(HttpStatus.TOO_MANY_REQUESTS, "Too many incorrect codes. Request a new OTP.");
        }
        if (!passwordEncoder.matches(rawOtp, token.getHashedOtp())) {
            token.recordFailedAttempt();
            otpTokenRepository.save(token);
            throw new OtpRejectedException(HttpStatus.BAD_REQUEST, "Invalid OTP. Use the newest code; earlier codes stop working after a resend.");
        }

        String pendingUserJson = token.getPendingRegistration();
        if (pendingUserJson == null) pendingUserJson = redisTemplate.opsForValue().get(PENDING_USER_PREFIX + email);
        User user;

        if (pendingUserJson == null) {
            // Legacy fallback for users registered before Redis integration
            user = userRepository.findByEmail(email)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Registration session expired. Please register again."));
            if (Boolean.TRUE.equals(user.getIsVerified())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email is already verified.");
            }
            user.setIsVerified(true);
            user = userRepository.save(user);
        } else {
            try {
                AuthDto.RegisterRequest request = objectMapper.readValue(pendingUserJson, AuthDto.RegisterRequest.class);
                user = User.builder()
                        .email(request.getEmail())
                        .hashedPassword(request.getPassword()) // Already hashed in register()
                        .fullName(request.getFullName())
                        .phoneNumber(PhoneNumbers.canonical(request.getPhoneNumber()))
                        .isActive(true)
                        .isVerified(true)
                        .build();
                user = userRepository.save(user);
                
                OutboxEvent userCreatedEvent = new OutboxEvent("user.created", objectMapper.createObjectNode()
                        .put("userId", user.getId().toString()).put("email", user.getEmail())
                        .put("fullName", user.getFullName()).toString());
                outboxEventRepository.save(userCreatedEvent);
                
                // PostgreSQL consumes the registration and OTP in the same transaction.
                // Legacy Redis entries expire naturally; do not delete before commit.
            } catch (Exception e) {
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Error processing registration data");
            }
        }

        // Consume OTP to prevent reuse
        otpTokenRepository.deleteByEmail(email);

        String jwt = tokenProvider.generateToken(user.getId(), user.getEmail(), user.getRole());
        String refreshToken = UUID.randomUUID().toString();
        refreshTokenRepository.save(new RefreshToken(refreshToken, user.getId(), ZonedDateTime.now().plusDays(30), ipAddress, userAgent));

        return AuthDto.AuthResponse.builder()
                .accessToken(jwt)
                .refreshToken(refreshToken)
                .tokenType("bearer")
                .user(mapToUserResponse(user))
                .build();
    }

    @Transactional
    public AuthDto.MessageResponse resendOtp(String email) {
        otpTokenRepository.lockEmail(email);
        if (userRepository.findByEmail(email).map(User::getIsVerified).orElse(false)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email is already verified.");
        }
        OtpToken challenge = otpTokenRepository.findByEmail(email)
                .orElseGet(() -> new OtpToken(email, "", ZonedDateTime.now()));
        String pendingUserJson = challenge.getPendingRegistration();
        if (pendingUserJson == null) pendingUserJson = redisTemplate.opsForValue().get(PENDING_USER_PREFIX + email);

        if (pendingUserJson == null) {
            User user = userRepository.findByEmail(email)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No pending registration found for this email."));
            if (Boolean.TRUE.equals(user.getIsVerified())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email is already verified.");
            }
        }

        // Replace the challenge in place while holding the per-email transaction lock.

        String rawOtp = generateOtp();
        String hashedOtp = passwordEncoder.encode(rawOtp);
        ZonedDateTime otpExpiresAt = ZonedDateTime.now().plusMinutes(10);
        challenge.renew(hashedOtp, otpExpiresAt, pendingUserJson);
        otpTokenRepository.save(challenge);
        
        OutboxEvent outboxEvent = new OutboxEvent("otp.requested", emailPayload(email, "otp", rawOtp, otpExpiresAt));
        outboxEventRepository.save(outboxEvent);

        return new AuthDto.MessageResponse("A new OTP email is queued for delivery. Use the latest code when it arrives.");
    }

    private static final class OtpRejectedException extends ResponseStatusException {
        OtpRejectedException(HttpStatus status, String reason) { super(status, reason); }
    }

    private String emailPayload(String email, String field, String credential, ZonedDateTime expiresAt) {
        return objectMapper.createObjectNode().put("email", email).put(field, credential)
                .put("expiresAt", expiresAt.toInstant().toString()).toString();
    }

    private String generateOtp() {
        int otp = 100000 + secureRandom.nextInt(900000);
        return String.valueOf(otp);
    }

    private AccountSecurityService accountSecurity;
    @org.springframework.beans.factory.annotation.Autowired
    public void setAccountSecurity(AccountSecurityService service) { accountSecurity = service; }

    @Transactional
    public AuthDto.AuthResponse login(AuthDto.LoginRequest request, String ipAddress, String userAgent) {
        User user = userRepository.findByEmailForUpdate(request.getEmail())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid credentials"));

        if (!passwordEncoder.matches(request.getPassword(), user.getHashedPassword())) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid credentials");
        }

        if (!Boolean.TRUE.equals(user.getIsActive())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account is disabled");
        }

        if (!Boolean.TRUE.equals(user.getIsVerified())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Verify your email before signing in.");
        }

        accountSecurity.verifyLogin(user.getId(), request.getCode());
        accountSecurity.loginAlert(user, userAgent);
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

    @Transactional
    public AuthDto.TokenResponse tokenFormLogin(String username, String password) {
        AuthDto.LoginRequest request = new AuthDto.LoginRequest(username, password);
        AuthDto.AuthResponse response = login(request, "unknown", "unknown");
        return AuthDto.TokenResponse.builder()
                .access_token(response.getAccessToken())
                .token_type("bearer")
                .build();
    }

    @Transactional
    public void createPasswordResetToken(String email) {
        User user = userRepository.findByEmail(email).orElse(null);
        if (user == null) {
            // Prevent email enumeration via timing attacks by doing dummy work
            UUID.randomUUID().toString();
            return;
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
                emailPayload(user.getEmail(), "resetToken", token, resetToken.getExpiresAt())
        );
        outboxEventRepository.save(outboxEvent);
    }

    @Transactional
    public void confirmPasswordReset(String token, String newPassword) {
        PasswordPolicy.validate(newPassword);
        PasswordResetToken resetToken = resetTokenRepository.findByToken(token)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid reset token"));

        if (Boolean.TRUE.equals(resetToken.getUsed()) || resetToken.getExpiresAt().isBefore(ZonedDateTime.now())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expired or already used token");
        }

        User user = userRepository.findForUpdate(resetToken.getUserId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

        user.changePassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);
        revokeRefreshSessions(user.getId());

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

        User user = userRepository.findForUpdate(refreshToken.getUserId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "User not found"));

        if (!Boolean.TRUE.equals(user.getIsActive())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Account is disabled");
        }

        // Serialize rotation with password changes/logout, then recheck consumption.
        refreshToken = refreshTokenRepository.findByToken(request.getRefreshToken())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid refresh token"));
        // Device Fingerprinting Check
        if (refreshToken.getIpAddress() != null && !refreshToken.getIpAddress().equals(ipAddress)) {
            // Log security warning: Potential token hijack from different IP
            // In a strict environment, we could throw an exception here.
        }

        // Rotate token
        String newRefreshToken = UUID.randomUUID().toString();
        refreshToken.setToken(newRefreshToken);
        refreshToken.setExpiresAt(ZonedDateTime.now().plusDays(30));
        refreshToken.setIpAddress(ipAddress); refreshToken.setUserAgent(userAgent);
        refreshToken.setLastUsedAt(ZonedDateTime.now());
        refreshTokenRepository.save(refreshToken);

        String token = tokenProvider.generateToken(user.getId(), user.getEmail(), user.getRole());

        return AuthDto.AuthResponse.builder()
                .accessToken(token)
                .refreshToken(newRefreshToken)
                .tokenType("bearer")
                .user(mapToUserResponse(user))
                .build();
    }

    @Transactional
    public void revokeRefreshSessions(UUID userId) {
        refreshTokenRepository.deleteByUserId(userId);
    }

    @Transactional
    public void logout(String accessToken) {
        UUID userId = tokenProvider.getUserIdFromToken(accessToken);
        userRepository.findForUpdate(userId);
        revokeRefreshSessions(userId);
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
                .nationality(user.getNationality())
                .bloodGroup(user.getBloodGroup())
                .gender(user.getGender())
                .dateOfBirth(user.getDateOfBirth())
                .address(user.getAddress())
                .isActive(user.getIsActive())
                .isVerified(user.getIsVerified())
                .role(user.getRole())
                .createdAt(user.getCreatedAt() != null ? user.getCreatedAt().toInstant() : null)
                .build();
    }

    public User getUserById(UUID id) {
        return userRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }
}
