package com.ridersync.rides;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.security.SessionAuthority;
import com.zaxxer.hikari.HikariDataSource;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.jdbc.DataSourceProperties;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.util.ContentCachingResponseWrapper;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.when;

/** Run explicitly against a disposable database. Only aggregate counters leave the browser driver. */
@EnabledIfEnvironmentVariable(named = "MAP_PILOT_BENCHMARK", matches = "1")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "server.address=127.0.0.1", "JWT_SECRET=test-only-map-benchmark-secret-at-least-32-characters",
    "spring.kafka.listener.auto-startup=false", "spring.jpa.hibernate.ddl-auto=validate",
    "ridersync.map-pilot.enabled=true"
})
@Testcontainers
@Import(RideMapBenchmarkTest.Instrumentation.class)
class RideMapBenchmarkTest {
    @Container static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
    }

    static class Work {
        int statements;
        int profileBatches;
    }
    static final ThreadLocal<Work> current = new ThreadLocal<>();

    public static class CountingPool extends HikariDataSource {
        @Override public Connection getConnection() throws SQLException {
            Connection connection = super.getConnection();
            return current.get() == null ? connection : instrument(Connection.class, connection);
        }

        private static <T> T instrument(Class<T> type, Object delegate) {
            return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, method, args) -> {
                if (delegate instanceof Statement && method.getName().startsWith("execute")) current.get().statements++;
                try {
                    Object result = method.invoke(delegate, args);
                    // Count both JdbcTemplate and Hibernate reads at the same JDBC boundary.
                    if (delegate instanceof Connection && result instanceof Statement) {
                        return instrument(method.getReturnType(), result);
                    }
                    return result;
                } catch (InvocationTargetException error) {
                    throw error.getCause();
                }
            }));
        }
    }

    @TestConfiguration
    static class Instrumentation {
        @Bean @ConfigurationProperties("spring.datasource.hikari")
        CountingPool dataSource(DataSourceProperties properties) {
            return properties.initializeDataSourceBuilder().type(CountingPool.class).build();
        }
        @Bean Filter workCounters() {
            return (request, response, chain) -> {
                var work = new Work();
                current.set(work);
                var wrapped = new ContentCachingResponseWrapper((HttpServletResponse) response);
                try {
                    chain.doFilter(request, wrapped);
                    wrapped.setIntHeader("X-Test-Sql", work.statements);
                    wrapped.setIntHeader("X-Test-Profile-Batches", work.profileBatches);
                    wrapped.copyBodyToResponse();
                } finally {
                    current.remove();
                }
            };
        }
    }

    @Autowired RideRepository rides;
    @Autowired RideParticipantRepository people;
    @MockBean SessionAuthority sessions;
    @MockBean AuthServiceClient profiles;
    @LocalServerPort int port;

    private UUID seedRide(int size) {
        var owner = new UUID(0, 1);
        var ride = Ride.builder().creatorId(owner).title("Benchmark ride").description("A group ride with two saved stops.")
                .privacy("PRIVATE").status("PUBLISHED").joinCode(UUID.randomUUID().toString().substring(0, 8)).build();
        var stops = new ArrayList<Waypoint>();
        for (int i = 0; i < 2; i++) {
            stops.add(Waypoint.builder().ride(ride).sequenceOrder(i).locationName("Stop " + i)
                    .latitude(9.2 + i * 0.002).longitude(76.7 + i * 0.002).build());
        }
        ride.setWaypoints(stops);
        rides.saveAndFlush(ride);
        for (int i = 1; i <= size; i++) {
            people.save(RideParticipant.builder().rideId(ride.getId()).userId(new UUID(0, i))
                    .role(i == 1 ? "LEADER" : "RIDER").status("ACCEPTED").build());
        }
        return ride.getId();
    }

    @Test void measure() throws Exception {
        int size = Integer.parseInt(System.getenv().getOrDefault("MAP_PILOT_RIDERS", "10"));
        if (!List.of(2, 10, 50, 100).contains(size)) throw new IllegalArgumentException("Choose 2, 10, 50 or 100 riders");
        var viewer = new UUID(0, 2);
        UUID ride = seedRide(size);
        String token = fixtureToken(viewer);
        int delay = Integer.parseInt(System.getenv().getOrDefault("MAP_PILOT_PROFILE_MS", "0"));
        org.mockito.stubbing.Answer<List<Map<String, Object>>> batch = call -> {
            if (current.get() != null) current.get().profileBatches++;
            if (delay > 0) Thread.sleep(delay);
            List<UUID> ids = call.getArgument(0);
            return ids.stream().map(id -> Map.<String, Object>of("id", id.toString(), "full_name", "Test rider " + id.getLeastSignificantBits(),
                    "avatar_url", "/avatar_placeholder.jpg")).toList();
        };
        when(profiles.getUsersBatch(anyList())).thenAnswer(batch);
        when(profiles.getUsersBatchForMap(anyList())).thenAnswer(batch);

        var driver = new ProcessBuilder("node", "scripts/ride-map-benchmark.mjs")
                .directory(Path.of("../../frontend").toAbsolutePath().normalize().toFile()).redirectErrorStream(true);
        driver.environment().put("MAP_PILOT_SERVICE", "http://127.0.0.1:" + port);
        driver.environment().put("MAP_PILOT_TEST_TOKEN", token);
        driver.environment().put("MAP_PILOT_RIDE", ride.toString());
        driver.environment().put("MAP_PILOT_JDK", Runtime.version().toString());
        if ("compare".equals(System.getenv("MAP_PILOT_PHASE"))) {
            driver.environment().put("MAP_PILOT_OWNER_TOKEN", fixtureToken(new UUID(0, 1)));
            for (String mode : List.of("baseline", "rest", "graphql")) {
                driver.environment().put("MAP_PILOT_REVOKE_" + mode, seedRide(size).toString());
            }
            for (int groupSize : List.of(2, 10, 50, 100)) {
                driver.environment().put("MAP_PILOT_RIDE_" + groupSize,
                        (size == groupSize ? ride : seedRide(groupSize)).toString());
            }
        }
        driver.environment().put("MAP_PILOT_VIEWER", viewer.toString());
        var process = driver.start();
        try {
            process.getOutputStream().close();
            process.getInputStream().transferTo(System.out);
            assertEquals(0, process.waitFor(), "Browser benchmark failed");
        } finally {
            process.destroy();
        }
    }

    private String fixtureToken(UUID actor) {
        String token = Jwts.builder().subject(actor.toString()).claim("role", "ROLE_USER")
                .signWith(Keys.hmacShaKeyFor("test-only-map-benchmark-secret-at-least-32-characters"
                        .getBytes(StandardCharsets.UTF_8))).compact();
        when(sessions.current(token,actor)).thenReturn(new SessionAuthority.Current(actor, "ROLE_USER"));
        return token;
    }
}
