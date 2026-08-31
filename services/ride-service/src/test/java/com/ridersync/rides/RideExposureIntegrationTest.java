package com.ridersync.rides;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.kafka.core.KafkaTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import javax.sql.DataSource;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;

import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"JWT_SECRET=test-only-ride-secret-at-least-32-characters", "spring.jpa.hibernate.ddl-auto=validate", "spring.kafka.listener.auto-startup=false", "spring.kafka.bootstrap-servers=127.0.0.1:1"})
@Testcontainers
@SuppressWarnings("null")
public class RideExposureIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
    }
    @MockBean KafkaTemplate<String, String> kafka;
    @MockBean GraphHopperClient router;
    @Autowired RideParticipantRepository participants;
    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate db;


    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private RideRepository rideRepository;

    @Test
    @DisplayName("Should not expose private rides on public feed")
    public void testPublicFeedHidesPrivateRides() {
        Ride privateRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode(UUID.randomUUID().toString().substring(0,8))
                .build();
        rideRepository.save(privateRide);

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides", String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).doesNotContain("Secret Ride");
        assertThat(response.getBody()).doesNotContain(privateRide.getJoinCode());
    }

    @Test
    @DisplayName("Should return 401 when anonymous user requests private ride by ID")
    public void testPrivateRideRequiresAuth() {
        Ride privateRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode(UUID.randomUUID().toString().substring(0,8))
                .build();
        UUID rideId = rideRepository.save(privateRide).getId();

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(response.getBody()).doesNotContain(privateRide.getJoinCode());
    }

    @Test
    @DisplayName("Should not leak joinCode on public ride details")
    public void testPublicRideHidesJoinCode() {
        Ride publicRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Public Ride")
                .privacy("PUBLIC")
                .status("PLANNED")
                .joinCode("NOLEAK58")
                .build();
        UUID rideId = rideRepository.save(publicRide).getId();

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("Public Ride");
        assertThat(response.getBody()).doesNotContain("NOLEAK58");
    }
    private HttpHeaders headers(UUID user) {
        var headers = new HttpHeaders();
        headers.setBearerAuth(Jwts.builder().subject(user.toString()).claim("role", "ROLE_USER")
                .expiration(new java.util.Date(System.currentTimeMillis() + 60_000))
                .signWith(Keys.hmacShaKeyFor("test-only-ride-secret-at-least-32-characters".getBytes(StandardCharsets.UTF_8)))
                .compact());
        return headers;
    }

    private ResponseEntity<JsonNode> call(HttpMethod method, String path, UUID user, Object body) {
        return restTemplate.exchange("/api/v1/rides" + path, method, new HttpEntity<>(body, headers(user)), JsonNode.class);
    }

    private Map<String, Object> draft(String title) {
        return new java.util.HashMap<>(Map.of("title", title, "waypoints", List.of(
                Map.of("sequence_order", 0, "location_name", "Start", "latitude", 9.9, "longitude", 76.2),
                Map.of("sequence_order", 1, "location_name", "Finish", "latitude", 10.0, "longitude", 76.3))));
    }

    @Test void invalidWaypointPositionRejectsCreateAndReplacementBeforeRouting() {
        UUID leader = UUID.randomUUID();
        Ride saved = rideRepository.save(Ride.builder().creatorId(leader).title("Original route").privacy("PRIVATE").build());
        long before = rideRepository.count();
        var request = draft("Invalid itinerary");
        var origin = Map.of("sequence_order", 0, "latitude", 9, "longitude", 76);
        var finish = new java.util.HashMap<String, Object>(Map.of("latitude", 10, "longitude", 77));
        request.put("waypoints", List.of(origin, finish));
        // First iteration checks a missing key; the others check explicit JSON values.
        for (Object value : new Object[]{null, 0, -1, 1.2, "2", true, 2147483648L}) {
            if (value != null) finish.put("sequence_order", value);
            for (var response : List.of(call(HttpMethod.POST, "", leader, request),
                    call(HttpMethod.PUT, "/" + saved.getId(), leader, request))) {
                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(response.getBody().path("field").asText()).isEqualTo("waypoints");
                assertThat(response.getBody().path("message").asText()).contains("sequence_order");
            }
        }
        verifyNoInteractions(router);
        assertThat(rideRepository.count()).isEqualTo(before);
        assertThat(rideRepository.findById(saved.getId()).orElseThrow().getTitle()).isEqualTo("Original route");
    }

    @Test void unsupportedVisibilityRejectsCreateAndEditBeforeRouting() {
        UUID leader = UUID.randomUUID();
        Ride ride = rideRepository.save(Ride.builder().creatorId(leader).title("Friends only")
                .privacy("PRIVATE").status("PLANNED").build());
        long before = rideRepository.count();
        var body = draft("Changed title");
        for (Object bad : new Object[]{"FRIENDS", "  ", "publıc", null, true, 1, List.of("PUBLIC"), Map.of("mode", "PUBLIC")}) {
            body.put("privacy", bad);
            var create = call(HttpMethod.POST, "", leader, body);
            var edit = call(HttpMethod.PUT, "/" + ride.getId(), leader, body);
            for (var response : List.of(create, edit)) {
                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(response.getBody().path("field").asText()).isEqualTo("privacy");
            }
        }
        assertThat(rideRepository.count()).isEqualTo(before);
        assertThat(rideRepository.findById(ride.getId()).orElseThrow().getTitle()).isEqualTo("Friends only");
        verifyNoInteractions(router);
    }

    @Test void explicitVisibilityChangesAndMembershipDetermineAccessAcrossAccounts() {
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(10, 15));
        UUID owner = UUID.randomUUID(), rider = UUID.randomUUID(), guest = UUID.randomUUID();
        var body = draft("Visibility " + UUID.randomUUID());
        var created = call(HttpMethod.POST, "", owner, body);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(created.getBody().path("privacy").asText()).isEqualTo("PUBLIC");
        UUID id = UUID.fromString(created.getBody().path("id").asText());
        String path = "/" + id;

        body.put("privacy", "private");
        var restricted = call(HttpMethod.PUT, path, owner, body);
        assertThat(restricted.getStatusCode()).isEqualTo(HttpStatus.OK);
        String code = restricted.getBody().path("join_code").asText();
        assertThat(code).isNotBlank();
        assertThat(restricted.getBody().path("privacy").asText()).isEqualTo("PRIVATE");
        body.remove("privacy");
        assertThat(call(HttpMethod.PUT, path, owner, body).getBody().path("join_code").asText()).isEqualTo(code);

        assertThat(call(HttpMethod.GET, path, guest, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.GET, "?paginate=true&search=Visibility", guest, null).getBody().path("total").asInt()).isZero();
        assertThat(call(HttpMethod.POST, path + "/join", guest, Map.of()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, "/join-by-code/" + code, rider, Map.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
        var privateDetail = call(HttpMethod.GET, path, rider, null);
        assertThat(privateDetail.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(privateDetail.getBody().path("join_code").asText("")).isEmpty();
        assertThat(call(HttpMethod.GET, "?mineOnly=true", rider, null).getBody().toString()).contains(id.toString());

        var invited = RideParticipant.builder().rideId(id).userId(guest).role("RIDER").status("INVITED").build();
        participants.saveAndFlush(invited);
        for (String status : List.of("INVITED", "REJECTED")) {
            invited.setStatus(status);
            participants.saveAndFlush(invited);
            var membership = call(HttpMethod.GET, path + "/membership", guest, null).getBody();
            assertThat(membership.path("member").booleanValue()).isFalse();
            assertThat(membership.path("status").asText()).isEqualTo(status);
            assertThat(call(HttpMethod.GET, path, guest, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
            assertThat(call(HttpMethod.GET, "?mineOnly=true", guest, null).getBody().toString()).doesNotContain(id.toString());
        }

        assertThat(call(HttpMethod.POST, path + "/leave", rider, Map.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET, path, rider, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        body.put("privacy", "PUBLIC");
        assertThat(call(HttpMethod.PUT, path, guest, body).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.PUT, path, owner, body).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET, path, guest, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET, "?search=Visibility", guest, null).getBody().toString()).contains(id.toString());
        assertThat(call(HttpMethod.POST, "/join-by-code/" + code, rider, Map.of()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        body.put("privacy", "PRIVATE");
        assertThat(call(HttpMethod.PUT, path, owner, body).getBody().path("join_code").asText()).isNotEqualTo(code);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void waitingJoinsRecheckVisibilityAndCodeAfterAnEdit(boolean usingCode) throws Exception {
        UUID rider = UUID.randomUUID();
        String code = UUID.randomUUID().toString().substring(0, 8);
        Ride ride = rideRepository.save(Ride.builder().creatorId(UUID.randomUUID()).title("Club ride")
                .status("PLANNED").privacy(usingCode ? "PRIVATE" : "PUBLIC").joinCode(usingCode ? code : null).build());
        String path = usingCode ? "/join-by-code/" + code : "/" + ride.getId() + "/join";
        try (var connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (var change = connection.prepareStatement("UPDATE rides_schema.rides SET privacy=?, join_code=? WHERE id=? RETURNING pg_backend_pid()")) {
                change.setString(1, usingCode ? "PUBLIC" : "PRIVATE");
                change.setString(2, usingCode ? null : code);
                change.setObject(3, ride.getId());
                try (var changed = change.executeQuery()) {
                    assertThat(changed.next()).isTrue();
                    int editorPid = changed.getInt(1);
                    var join = CompletableFuture.supplyAsync(() -> call(HttpMethod.POST, path, rider, Map.of()));
                    await().atMost(Duration.ofSeconds(10)).until(() -> Boolean.TRUE.equals(db.queryForObject(
                            "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))",
                            Boolean.class, editorPid)));
                    connection.commit();
                    assertThat(join.get(10, TimeUnit.SECONDS).getStatusCode())
                            .isEqualTo(usingCode ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN);
                }
            } finally {
                connection.rollback();
            }
        }
        assertThat(participants.findByRideIdAndUserId(ride.getId(), rider)).isEmpty();
    }

    @Test void adminAnalyticsRejectAnonymousAndOrdinaryRiders() {
        assertThat(restTemplate.getForEntity("/api/v1/rides/admin/analytics/growth",String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.GET, "/admin/analytics/growth", UUID.randomUUID(), null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }
}
