package com.ridersync.auth.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import org.springframework.lang.NonNull;

@Component
public class RateLimitFilter extends OncePerRequestFilter {

    private final StringRedisTemplate redisTemplate;
    private final RedisScript<Long> rateLimitScript;

    public RateLimitFilter(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
        
        // Sliding Window Counter Lua Script
        String script = "local current_time = tonumber(ARGV[1])\n" +
                "local limit = tonumber(ARGV[2])\n" +
                "local window_size = tonumber(ARGV[3])\n" +
                "local current_window = math.floor(current_time / window_size)\n" +
                "local previous_window = current_window - 1\n" +
                "local current_key = KEYS[1] .. ':' .. current_window\n" +
                "local previous_key = KEYS[1] .. ':' .. previous_window\n" +
                "local current_count = tonumber(redis.call('GET', current_key) or '0')\n" +
                "local previous_count = tonumber(redis.call('GET', previous_key) or '0')\n" +
                "local overlap_fraction = (window_size - (current_time % window_size)) / window_size\n" +
                "local estimated_count = math.floor(previous_count * overlap_fraction) + current_count\n" +
                "if estimated_count >= limit then\n" +
                "    return 0\n" +
                "else\n" +
                "    redis.call('INCR', current_key)\n" +
                "    redis.call('PEXPIRE', current_key, window_size * 2)\n" +
                "    return 1\n" +
                "end";
                
        this.rateLimitScript = new DefaultRedisScript<>(script, Long.class);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        // This authenticated service-to-service read may serve many riders behind one peer.
        return "GET".equals(request.getMethod()) && "/api/v1/auth/session-identity".equals(request.getRequestURI());
    }

    @Override
    @SuppressWarnings("null")
    protected void doFilterInternal(@NonNull HttpServletRequest request, @NonNull HttpServletResponse response, @NonNull FilterChain filterChain)
            throws ServletException, IOException {

        if (request.getRequestURI().startsWith("/api/v1/auth")) {
            boolean sosAck = "/api/v1/auth/sos/ack".equals(request.getRequestURI());
            // Keep link retries independent from login/OTP traffic. Use the socket peer
            // for this public endpoint so a caller-supplied forwarding header cannot select a new bucket.
            String bucket = sosAck ? "rate_limit:sos_ack:" + request.getRemoteAddr() : "rate_limit:" + getClientIP(request);
            long currentTime = System.currentTimeMillis();
            long limit = 100; // 100 requests per minute
            long windowSize = 60000; // 1 minute in milliseconds

            try {
                Long result = redisTemplate.execute(
                        rateLimitScript,
                        Collections.singletonList(bucket),
                        String.valueOf(currentTime),
                        String.valueOf(limit),
                        String.valueOf(windowSize)
                );

                if (result == null || result == 0) {
                    response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
                    response.getWriter().write("Too many requests. Please try again later.");
                    return;
                }
            } catch (Exception e) {
                // In case Redis is down, we can choose to either fail open or closed.
                // Failing open ensures authentication still works even if Redis rate limiter fails.
                logger.error("Rate limiter Redis failure: " + e.getMessage());
            }
        }

        filterChain.doFilter(request, response);
    }

    private String getClientIP(HttpServletRequest request) {
        String xfHeader = request.getHeader("X-Forwarded-For");
        if (xfHeader == null || xfHeader.isEmpty()) {
            return request.getRemoteAddr();
        }
        return xfHeader.split(",")[0];
    }
}
