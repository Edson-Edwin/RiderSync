package com.ridersync.rides.security;

import com.sun.net.httpserver.HttpServer;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.junit.jupiter.api.Assertions.*;

@Testcontainers
class DatabaseSessionLookupIntegrationTest {
    @Container static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @Container static final GenericContainer<?> valkey = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @Test void migrationRemovesAuthHttpDependencyAndKeepsLiveSessionDecisions() throws Exception {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var db = new JdbcTemplate(source);
        var connection = new LettuceConnectionFactory(valkey.getHost(), valkey.getMappedPort(6379));
        connection.afterPropertiesSet();
        var redis = new StringRedisTemplate(connection);
        var subject = UUID.randomUUID();
        var secret = "local-disposable-session-test-key-over-32-bytes";
        var token = Jwts.builder().subject(subject.toString()).claim("role", "ROLE_ADMIN")
                .expiration(Date.from(Instant.now().plusSeconds(300)))
                .signWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8))).compact();

        var requests = new AtomicInteger();
        var auth = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        auth.createContext("/api/v1/auth/session-identity", exchange -> {
            requests.incrementAndGet();
            exchange.sendResponseHeaders(401, -1);
            exchange.close();
        });
        auth.start();
        String origin = "http://127.0.0.1:" + auth.getAddress().getPort();
        var shared = new DatabaseSessionLookup(source, redis, "", "", "");
        // When using a separate Auth database, the ordinary Rides connection cannot see its schema.
        var separate = new DatabaseSessionLookup(new DriverManagerDataSource(), redis, postgres.getJdbcUrl(),
                "session_reader", "test-only-reader-password");
        try {
            var authority = new SessionAuthority(origin, Optional.of(shared));
            assertNull(authority.current(token, subject));
            assertEquals(1, requests.get());
            auth.stop(0);
            var migrations = Path.of("../auth-service/src/main/resources/db/migration").toAbsolutePath().normalize();
            Flyway.configure().dataSource(source).schemas("auth_schema").locations("filesystem:" + migrations)
                    .target("51").load().migrate();
            db.execute("CREATE ROLE session_reader LOGIN PASSWORD 'test-only-reader-password'");
            db.execute("GRANT USAGE ON SCHEMA auth_schema TO session_reader");
            db.execute("GRANT EXECUTE ON FUNCTION auth_schema.active_session_identity_v1(uuid) TO session_reader");
            db.update("INSERT INTO auth_schema.users(id,email,hashed_password,role) VALUES (?, ?, ?, ?)",
                    subject, "rider@example.test", "fixture", "ROLE_ADMIN");

            for (var lookup : new DatabaseSessionLookup[]{shared, separate}) {
                var filter = new JwtAuthenticationFilter(new JwtTokenProvider(secret),
                        new SessionAuthority(origin, Optional.of(lookup)));
                assertSession(filter, token, 200, "ROLE_ADMIN");
                db.update("UPDATE auth_schema.users SET role='ROLE_USER' WHERE id=?", subject);
                assertSession(filter, token, 200, "ROLE_USER");
                redis.opsForValue().set("jwt:blacklist:" + token, "revoked", Duration.ofMinutes(5));
                assertSession(filter, token, 401, null);
                redis.delete("jwt:blacklist:" + token);
                db.update("UPDATE auth_schema.users SET is_active=false WHERE id=?", subject);
                assertSession(filter, token, 401, null);
                db.update("UPDATE auth_schema.users SET is_active=true,role='ROLE_ADMIN' WHERE id=?", subject);
            }
            db.execute("REVOKE EXECUTE ON FUNCTION auth_schema.active_session_identity_v1(uuid) FROM session_reader");
            assertSession(new JwtAuthenticationFilter(new JwtTokenProvider(secret),
                    new SessionAuthority(origin, Optional.of(separate))), token, 503, null);
            db.update("DELETE FROM auth_schema.users WHERE id=?", subject);
            assertNull(authority.current(token, subject));
            assertEquals(1, requests.get());
        } finally {
            auth.stop(0);
            shared.close();
            separate.close();
            connection.destroy();
            SecurityContextHolder.clearContext();
        }
    }

    private static void assertSession(JwtAuthenticationFilter filter, String token, int status, String role)
            throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/rides");
        request.addHeader("Authorization", "Bearer " + token);
        var response = new MockHttpServletResponse();
        SecurityContextHolder.clearContext();
        filter.doFilter(request, response, (req, res) -> {
            assertNotNull(role);
            assertEquals(role, SecurityContextHolder.getContext().getAuthentication()
                    .getAuthorities().iterator().next().getAuthority());
        });
        assertEquals(status, response.getStatus());
    }
}
