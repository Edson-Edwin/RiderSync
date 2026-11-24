package com.ridersync.auth.security;

import com.ridersync.auth.domain.User;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import org.springframework.lang.NonNull;
import java.util.Collections;
import java.util.UUID;
import com.ridersync.auth.service.TokenBlacklistService;

@Component
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private final JwtTokenProvider tokenProvider;
    private final TokenBlacklistService tokenBlacklistService;
    private final com.ridersync.auth.repository.UserRepository users;

    public JwtAuthenticationFilter(JwtTokenProvider tokenProvider, TokenBlacklistService tokenBlacklistService,
            com.ridersync.auth.repository.UserRepository users) {
        this.tokenProvider = tokenProvider;
        this.tokenBlacklistService = tokenBlacklistService;
        this.users = users;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        // A stale token from a deleted account must not block a fresh sign-in.
        return java.util.Set.of("/api/v1/notifications/provider/brevo", "/api/v1/auth/sos/ack", "/api/v1/auth/login", "/api/v1/auth/token", "/api/v1/auth/register",
                "/api/v1/auth/refresh", "/api/v1/auth/verify-otp", "/api/v1/auth/resend-otp",
                "/api/v1/auth/password-reset-request", "/api/v1/auth/password-reset-confirm").contains(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(@NonNull HttpServletRequest request, @NonNull HttpServletResponse response, @NonNull FilterChain filterChain)
            throws ServletException, IOException {
        
        String jwt = getJwtFromRequest(request);

        JwtTokenProvider.Identity identity = StringUtils.hasText(jwt) ? tokenProvider.authenticate(jwt) : null;
        if (identity != null) {
            if (tokenBlacklistService.isBlacklisted(jwt)) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                return;
            }

            UUID userId = identity.userId();
            User currentUser = users.findById(userId).orElse(null);
            if (currentUser == null || !Boolean.TRUE.equals(currentUser.getIsActive())) {
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                return;
            }
            String role = currentUser.getRole();
            
            if (role == null) {
                role = "ROLE_USER";
            }
            
            UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(
                    currentUser, null, Collections.singletonList(new SimpleGrantedAuthority(role)));
            authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));

            SecurityContextHolder.getContext().setAuthentication(authentication);
        }

        filterChain.doFilter(request, response);
    }

    private String getJwtFromRequest(HttpServletRequest request) {
        String bearerToken = request.getHeader("Authorization");
        if (StringUtils.hasText(bearerToken) && bearerToken.startsWith("Bearer ")) {
            return bearerToken.substring(7);
        }
        return null;
    }
}
