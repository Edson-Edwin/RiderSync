package com.ridersync.rides.security;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "auth-service.identity-mode", havingValue = "database")
final class DatabaseSessionLookup {
    private final JdbcTemplate database;
    private final StringRedisTemplate redis;
    private final HikariDataSource separatePool;

    DatabaseSessionLookup(DataSource rideSource, StringRedisTemplate redis,
            @Value("${auth-service.identity-jdbc-url:}") String url,
            @Value("${auth-service.identity-jdbc-username}") String username,
            @Value("${auth-service.identity-jdbc-password}") String password) {
        this.redis = redis;
        if (url.isBlank()) {
            separatePool = null;
            database = new JdbcTemplate(rideSource);
        } else {
            var config = new HikariConfig();
            config.setPoolName("auth-identity-reader");
            config.setJdbcUrl(url);
            config.setUsername(username);
            config.setPassword(password);
            config.setReadOnly(true);
            config.setMaximumPoolSize(2);
            config.setMinimumIdle(0);
            config.setConnectionTimeout(2000);
            config.setInitializationFailTimeout(-1);
            separatePool = new HikariDataSource(config);
            database = new JdbcTemplate(separatePool);
        }
        database.setQueryTimeout(3);
    }

    SessionAuthority.Current current(String jwt, UUID verifiedSubject) {
        // This is the authoritative key written by Auth's TokenBlacklistService.
        Boolean revoked = redis.hasKey("jwt:blacklist:" + jwt);
        if (revoked == null) {
            throw new DataAccessResourceFailureException("Session revocation lookup unavailable");
        }
        if (revoked) return null;
        return database.query("SELECT user_id, role FROM auth_schema.active_session_identity_v1(?)",
                rs -> rs.next() ? new SessionAuthority.Current(rs.getObject(1, UUID.class), rs.getString(2)) : null,
                verifiedSubject);
    }

    @PreDestroy
    void close() {
        if (separatePool != null) separatePool.close();
    }
}
