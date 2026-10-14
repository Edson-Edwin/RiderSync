package com.ridersync.auth.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Internal URLs become publicly routable on Render free services. */
@Component
@Profile("render")
public class InternalServiceFilter extends OncePerRequestFilter {
    private final byte[] expected;
    public InternalServiceFilter(@Value("${INTERNAL_API_TOKEN}") String token) {
        if (token.length() < 32) throw new IllegalArgumentException("INTERNAL_API_TOKEN must be at least 32 characters");
        expected = token.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (request.getRequestURI().startsWith("/api/v1/internal/")) {
            String token = request.getHeader("X-Service-Token");
            if (token == null || !MessageDigest.isEqual(expected, token.getBytes(StandardCharsets.UTF_8))) {
                response.setStatus(401);
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
