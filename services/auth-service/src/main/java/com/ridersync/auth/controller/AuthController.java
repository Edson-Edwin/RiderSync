package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.service.AuthService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.util.StringUtils;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/register")
    public ResponseEntity<AuthDto.MessageResponse> register(@Valid @RequestBody AuthDto.RegisterRequest request, HttpServletRequest httpRequest) {
        return ResponseEntity.ok(authService.register(request, getClientIp(httpRequest), getUserAgent(httpRequest)));
    }

    @PostMapping("/verify-otp")
    public ResponseEntity<AuthDto.AuthResponse> verifyOtp(@Valid @RequestBody AuthDto.VerifyOtpRequest request, HttpServletRequest httpRequest) {
        return ResponseEntity.ok(authService.verifyOtp(request.getEmail(), request.getOtp(), getClientIp(httpRequest), getUserAgent(httpRequest)));
    }

    @PostMapping("/resend-otp")
    public ResponseEntity<AuthDto.MessageResponse> resendOtp(@Valid @RequestBody AuthDto.ResendOtpRequest request) {
        return ResponseEntity.ok(authService.resendOtp(request.getEmail()));
    }

    @PostMapping("/login")
    public ResponseEntity<AuthDto.AuthResponse> login(@Valid @RequestBody AuthDto.LoginRequest request, HttpServletRequest httpRequest) {
        return ResponseEntity.ok(authService.login(request, getClientIp(httpRequest), getUserAgent(httpRequest)));
    }

    @PostMapping(value = "/token", consumes = "application/x-www-form-urlencoded")
    public ResponseEntity<AuthDto.TokenResponse> tokenFormLogin(
            @RequestParam("username") String username,
            @RequestParam("password") String password) {
        return ResponseEntity.ok(authService.tokenFormLogin(username, password));
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthDto.AuthResponse> refresh(@Valid @RequestBody AuthDto.RefreshTokenRequest request, HttpServletRequest httpRequest) {
        return ResponseEntity.ok(authService.refreshToken(request, getClientIp(httpRequest), getUserAgent(httpRequest)));
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, String>> logout(HttpServletRequest request) {
        String bearerToken = request.getHeader("Authorization");
        if (StringUtils.hasText(bearerToken) && bearerToken.startsWith("Bearer ")) {
            authService.logout(bearerToken.substring(7));
        }
        return ResponseEntity.ok(Map.of("message", "Logged out successfully"));
    }

    public record SessionIdentity(@com.fasterxml.jackson.annotation.JsonProperty("user_id") java.util.UUID userId, String role) {}

    @GetMapping("/session-identity")
    public ResponseEntity<SessionIdentity> sessionIdentity(@AuthenticationPrincipal User user) {
        if(user==null) return ResponseEntity.status(401).build();
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(new SessionIdentity(user.getId(),user.getRole()==null?"ROLE_USER":user.getRole()));
    }

    @GetMapping("/me")
    public ResponseEntity<AuthDto.UserResponse> getCurrentUser(@AuthenticationPrincipal User proxyUser) {
        User realUser = authService.getUserById(proxyUser.getId());
        return ResponseEntity.ok(authService.mapToUserResponse(realUser));
    }

    @PostMapping("/password-reset-request")
    public ResponseEntity<Map<String, String>> requestPasswordReset(@Valid @RequestBody AuthDto.PasswordResetRequest request) {
        authService.createPasswordResetToken(request.getEmail());
        return ResponseEntity.ok(Map.of("message", "If this email is registered, password reset instructions have been sent."));
    }

    @PostMapping("/password-reset-confirm")
    public ResponseEntity<Map<String, String>> confirmPasswordReset(@Valid @RequestBody AuthDto.PasswordResetConfirm request) {
        authService.confirmPasswordReset(request.getToken(), request.getNewPassword());
        return ResponseEntity.ok(Map.of("message", "Password reset successful"));
    }

    private String getClientIp(HttpServletRequest request) {
        String xfHeader = request.getHeader("X-Forwarded-For");
        if (xfHeader == null) {
            return request.getRemoteAddr();
        }
        return xfHeader.split(",")[0];
    }

    private String getUserAgent(HttpServletRequest request) {
        return request.getHeader("User-Agent");
    }
}
