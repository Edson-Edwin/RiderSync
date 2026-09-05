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
    @MockBean com.ridersync.rides.client.AuthServiceClient auth;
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
    private String rideWithMembers(UUID owner, UUID... members) {
        var id = UUID.randomUUID();
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status,privacy) VALUES (?,?,'Club ride','PLANNED','PRIVATE')", id, owner);
        for (var member : members) {
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status) VALUES (?,?,'RIDER','ACCEPTED')", id, member);
        }
        return "/" + id;
    }

    private JsonNode offer(String path, UUID owner, UUID target, String role, long revision) {
        var response = call(HttpMethod.POST, path + "/leadership/offers", owner,
                Map.of("user_id", target, "role", role, "revision", revision));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private String decision(String path, JsonNode snapshot, UUID target, String action) {
        for (var offer : snapshot.path("offers")) {
            if (offer.path("user_id").asText().equals(target.toString())) {
                return path + "/leadership/offers/" + offer.path("id").asText() + "/" + action;
            }
        }
        throw new AssertionError("No pending offer for rider " + target);
    }

    @Test void delegatesOnlyAcceptedRolesAndRevokesOperationalAccess() {
        UUID owner = UUID.randomUUID(), coleader = UUID.randomUUID(), sweep = UUID.randomUUID(), outsider = UUID.randomUUID();
        String path = rideWithMembers(owner, coleader, sweep);
        var base = path + "/leadership";
        assertThat(restTemplate.getForEntity("/api/v1/rides" + base, JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.GET, base, outsider, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, base + "/offers", owner, Map.of("user_id", coleader,"role","CO_LEADER")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var offered = offer(path, owner, coleader, "CO_LEADER", 0);
        assertThat(offered.path("roles").path(owner.toString()).asText()).isEqualTo("OWNER");
        assertThat(offered.path("roles").path(coleader.toString()).asText()).isEqualTo("RIDER");
        assertThat(offered.path("roles").has(outsider.toString())).isFalse();
        var accept = decision(path, offered, coleader, "accept");
        var version = Map.of("revision", offered.path("revision").asLong());
        assertThat(call(HttpMethod.POST, path + "/start", coleader, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, accept, sweep, version).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var accepted = call(HttpMethod.POST, accept, coleader, version);
        assertThat(accepted.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(accepted.getBody().path("roles").path(coleader.toString()).asText()).isEqualTo("CO_LEADER");
        assertThat(accepted.getBody().path("history").get(0).path("action").asText()).isEqualTo("ACCEPTED");
        assertThat(call(HttpMethod.POST, accept, coleader, version).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var current = accepted.getBody().path("revision").asLong();
        assertThat(call(HttpMethod.POST, base + "/offers", coleader, Map.of("user_id", sweep,"role","SWEEP","revision",current)).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        when(auth.getUserByEmail("friend@example.com")).thenReturn(Map.of("id", outsider.toString()));
        assertThat(call(HttpMethod.POST, path + "/invite", coleader, Map.of("email", "friend@example.com")).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(call(HttpMethod.POST, path + "/participants/" + outsider + "/accept", coleader, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.DELETE, path, coleader, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.DELETE, path + "/participants/" + sweep, coleader, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/participants/" + sweep + "/reject", coleader, null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(10, 15));
        var route = new java.util.HashMap<String,Object>();
        route.put("waypoints", List.of(Map.of("sequence_order",0,"latitude",12.0,"longitude",77.0),Map.of("sequence_order",1,"latitude",13.0,"longitude",78.0)));
        route.put("start_location_name", "Club meeting point");
        var edited = call(HttpMethod.PUT, path, coleader, route);
        assertThat(edited.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(edited.getBody().path("title").asText()).isEqualTo("Club ride");
        assertThat(edited.getBody().path("start_location_name").asText()).isEqualTo("Club meeting point");
        route.put("privacy","PUBLIC");
        assertThat(call(HttpMethod.PUT, path, coleader, route).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/start", coleader, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var revoked = call(HttpMethod.POST, base + "/revoke", owner, Map.of("user_id",coleader,"revision",current));
        assertThat(revoked.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(revoked.getBody().path("roles").path(coleader.toString()).asText()).isEqualTo("RIDER");
        assertThat(call(HttpMethod.GET, base, coleader, null).getBody().path("roles")).isEqualTo(revoked.getBody().path("roles"));
        assertThat(call(HttpMethod.POST, path + "/end", coleader, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/end", owner, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST, base + "/offers", owner, Map.of("user_id",sweep,"role","SWEEP","revision",revoked.getBody().path("revision").asLong())).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test void ownershipTransferRequiresAcceptanceAndCancelsOutgoingOwnerOffers() {
        UUID owner = UUID.randomUUID(), successor = UUID.randomUUID(), rider = UUID.randomUUID();
        String path = rideWithMembers(owner, successor, rider);
        var first = offer(path, owner, rider, "CO_LEADER", 0);
        var transfer = offer(path, owner, successor, "OWNER", first.path("revision").asLong());
        assertThat(transfer.path("owner_id").asText()).isEqualTo(owner.toString());
        var response = call(HttpMethod.POST, decision(path, transfer, successor, "accept"), successor, Map.of("revision",transfer.path("revision").asLong()));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        var state = response.getBody();
        assertThat(state.path("owner_id").asText()).isEqualTo(successor.toString());
        assertThat(state.path("roles").path(successor.toString()).asText()).isEqualTo("OWNER");
        assertThat(state.path("roles").path(owner.toString()).asText()).isEqualTo("RIDER");
        assertThat(state.path("offers")).isEmpty();
        assertThat(call(HttpMethod.GET, path + "/membership", owner, null).getBody().path("role").asText()).isEqualTo("RIDER");
        assertThat(call(HttpMethod.GET, path + "/membership", successor, null).getBody().path("role").asText()).isEqualTo("LEADER");
        assertThat(call(HttpMethod.DELETE, path, owner, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/leave", successor, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.POST, decision(path, first, rider, "accept"), rider, Map.of("revision",state.path("revision").asLong())).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST, path + "/start", successor, null).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test void concurrentSweepOffersSerializeAndMembershipLossClearsActiveAndPendingRoles() throws Exception {
        UUID owner = UUID.randomUUID(), a = UUID.randomUUID(), b = UUID.randomUUID();
        String path = rideWithMembers(owner,a,b);
        String base = path + "/leadership";
        var tasks = List.of(a,b).stream().map(target -> CompletableFuture.supplyAsync(() ->
                call(HttpMethod.POST, base + "/offers", owner, Map.of("revision",0,"user_id",target,"role","SWEEP")))).toList();
        var results = new java.util.ArrayList<ResponseEntity<JsonNode>>();
        for (var task : tasks) results.add(task.get(10,TimeUnit.SECONDS));
        assertThat(results.stream().map(r -> r.getStatusCode().value())).containsExactlyInAnyOrder(200,409);
        var state = call(HttpMethod.GET, base, owner, null).getBody();
        var target = UUID.fromString(state.path("offers").get(0).path("user_id").asText());
        var other = target.equals(a) ? b : a;
        var declinePath = decision(path, state, target, "decline");
        state = call(HttpMethod.POST, declinePath, target, Map.of("revision",state.path("revision").asLong())).getBody();
        assertThat(state.path("history").get(0).path("action").asText()).isEqualTo("DECLINED");
        state = offer(path, owner,target,"SWEEP",state.path("revision").asLong());
        state = call(HttpMethod.POST, decision(path,state,target,"accept"), target, Map.of("revision",state.path("revision").asLong())).getBody();
        assertThat(call(HttpMethod.POST, base + "/offers", owner, Map.of("revision",state.path("revision").asLong(),"user_id",other,"role","SWEEP")).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST, path + "/start", target, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/leave", target, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        state = call(HttpMethod.GET, base, owner, null).getBody();
        assertThat(state.path("history").get(0).path("action").asText()).isEqualTo("REVOKED");
        assertThat(state.path("history").get(0).path("actor_id").asText()).isEqualTo(target.toString());
        state = offer(path, owner,other,"SWEEP",state.path("revision").asLong());
        assertThat(call(HttpMethod.DELETE, path + "/participants/" + other, owner, null).getStatusCode().is2xxSuccessful()).isTrue();
        state = call(HttpMethod.GET, base, owner,null).getBody();
        assertThat(state.path("offers")).isEmpty();
        assertThat(state.path("history").get(0).path("action").asText()).isEqualTo("CANCELLED");
        assertThat(state.path("history").get(0).path("actor_id").asText()).isEqualTo(owner.toString());
    }
    @Test void competingOwnershipOffersAndCancelVersusAcceptLeaveExactlyOneOwner() throws Exception {
        UUID owner = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID();
        String path = rideWithMembers(owner,first,second);
        String leadership = path + "/leadership";
        var competing = List.of(first, second).stream().map(target -> CompletableFuture.supplyAsync(() ->
                call(HttpMethod.POST, leadership + "/offers", owner, Map.of("revision",0,"user_id",target,"role","OWNER")))).toList();
        var outcomes = new java.util.ArrayList<Integer>();
        for (var response : competing) outcomes.add(response.get(10, TimeUnit.SECONDS).getStatusCode().value());
        assertThat(outcomes).containsExactlyInAnyOrder(200,409);
        var pending = call(HttpMethod.GET, leadership, owner, null).getBody();
        var target = UUID.fromString(pending.path("offers").get(0).path("user_id").asText());
        var version = Map.of("revision",pending.path("revision").asLong());
        var accept = CompletableFuture.supplyAsync(() -> call(HttpMethod.POST,decision(path,pending,target,"accept"),target,version));
        var cancel = CompletableFuture.supplyAsync(() -> call(HttpMethod.POST,decision(path,pending,target,"cancel"),owner,version));
        var accepted = accept.get(10,TimeUnit.SECONDS).getStatusCode().value();
        var cancelled = cancel.get(10,TimeUnit.SECONDS).getStatusCode().value();
        assertThat(List.of(accepted,cancelled)).containsExactlyInAnyOrder(200,409);
        var resulting = call(HttpMethod.GET, leadership, owner,null).getBody();
        UUID winner = accepted == 200 ? target : owner;
        UUID other = accepted == 200 ? owner : target;
        assertThat(resulting.path("offers")).isEmpty();
        assertThat(resulting.path("owner_id").asText()).isEqualTo(winner.toString());
        assertThat(call(HttpMethod.POST, path + "/start", other, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, path + "/start", winner, null).getStatusCode()).isEqualTo(HttpStatus.OK);
    }
    private JsonNode rollCall(String path, UUID actor) {
        var response = call(HttpMethod.GET,path + "/roll-call",actor,null);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private ResponseEntity<JsonNode> rollAction(String path, UUID actor, String action, long revision, Map<String,Object> fields) {
        var body = new java.util.HashMap<>(fields);
        body.put("revision",revision);
        body.put("action",action);
        return call(HttpMethod.POST,path + "/roll-call/actions",actor,body);
    }

    private JsonNode recordAction(String path, UUID actor, String action, Map<String,Object> fields) {
        long version = rollCall(path,actor).path("revision").asLong();
        var response = rollAction(path,actor,action,version,fields);
        assertThat(response.getStatusCode()).as("%s: %s",action,response.getBody()).isEqualTo(HttpStatus.OK);
        return response.getBody();
    }

    private JsonNode attendee(JsonNode state, UUID rider) {
        for (var member : state.path("members")) if (rider.toString().equals(member.path("user_id").asText())) return member;
        throw new AssertionError("Missing rider " + rider);
    }

    @Test void rollCallSeparatesRsvpFromPresenceAndRequiresActualConfirmationAtEachStop() throws Exception {
        UUID owner=UUID.randomUUID(), sweep=UUID.randomUUID(), late=UUID.randomUUID(), absent=UUID.randomUUID();
        String path=rideWithMembers(owner,sweep,late,absent);
        UUID id=UUID.fromString(path.substring(1));
        db.update("UPDATE rides_schema.ride_participants SET role='SWEEP' WHERE ride_id=? AND user_id=?",id,sweep);
        assertThat(restTemplate.getForEntity("/api/v1/rides"+path+"/roll-call",JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.GET,path+"/roll-call",UUID.randomUUID(),null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(rollCall(path,owner).path("enabled").asBoolean()).isFalse();
        assertThat(rollAction(path,late,"ENABLE",0,Map.of()).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var opened=recordAction(path,sweep,"ENABLE",Map.of());
        assertThat(opened.path("members")).hasSize(4);
        recordAction(path,late,"RSVP_LATE",Map.of());
        recordAction(path,absent,"RSVP_NOT_GOING",Map.of());
        recordAction(path,absent,"RSVP_GOING",Map.of());
        recordAction(path,absent,"RSVP_NOT_GOING",Map.of());
        recordAction(path,sweep,"RSVP_GOING",Map.of());
        assertThat(call(HttpMethod.POST,path+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        long seen=rollCall(path,owner).path("revision").asLong();
        var ownerCheck=CompletableFuture.supplyAsync(()->rollAction(path,owner,"CONFIRM",seen,Map.of()));
        var sweepCheck=CompletableFuture.supplyAsync(()->rollAction(path,sweep,"CONFIRM",seen,Map.of()));
        assertThat(ownerCheck.get(8,TimeUnit.SECONDS).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(sweepCheck.get(8,TimeUnit.SECONDS).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(rollAction(path,owner,"CONFIRM",seen,Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,path+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var checkpoint=recordAction(path,owner,"OPEN_CHECKPOINT",Map.of("checkpoint_name","Fuel stop"));
        assertThat(checkpoint.path("phase").asText()).isEqualTo("CHECKPOINT");
        db.update("INSERT INTO rides_schema.ride_location_snapshots(ride_id,user_id,latitude,longitude,observed_at) VALUES (?,?,12.9,77.5,now()-interval '5 minutes')",id,late);
        var lateState=rollCall(path,late);
        assertThat(lateState.path("members")).hasSize(1);
        var lateMember=attendee(lateState,late);
        assertThat(lateMember.path("last_seen_at").asText()).isNotBlank();
        assertThat(lateMember.path("departure_confirmed").asBoolean()).isFalse();
        assertThat(lateMember.path("checkpoint_confirmed").asBoolean()).isFalse();
        assertThat(lateMember.has("latitude")).isFalse();
        assertThat(rollAction(path,late,"CONFIRM",lateState.path("revision").asLong(),Map.of("user_id",owner,"note","Saw the rider")).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(rollAction(path,sweep,"CONFIRM",lateState.path("revision").asLong(),Map.of("user_id",late,"note"," ")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        recordAction(path,sweep,"CONFIRM",Map.of("user_id",late,"note","Spoke to the rider at the fuel pump"));
        var ownState=rollCall(path,late);
        assertThat(ownState.path("history").get(0).path("actor_id").asText()).isEqualTo(sweep.toString());
        assertThat(ownState.path("history").get(0).path("checkpoint_name").asText()).isEqualTo("Fuel stop");
        assertThat(ownState.path("history").get(0).path("created_at").asText()).isNotBlank();
        for(var event: ownState.path("history")) assertThat(event.path("user_id").asText()).isEqualTo(late.toString());
        assertThat(rollAction(path,sweep,"OPEN_FINISH",ownState.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        recordAction(path,sweep,"LEAVE_EARLY",Map.of());
        var firstStop=recordAction(path,owner,"CONFIRM",Map.of());
        var secondStop=recordAction(path,owner,"OPEN_CHECKPOINT",Map.of("checkpoint_name","Fuel stop"));
        assertThat(attendee(secondStop,late).path("checkpoint_confirmed").asBoolean()).isFalse();
        assertThat(rollAction(path,late,"CONFIRM",firstStop.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        recordAction(path,owner,"CONFIRM",Map.of());
        recordAction(path,late,"CONFIRM",Map.of());
        recordAction(path,owner,"OPEN_FINISH",Map.of());
        recordAction(path,owner,"CONFIRM",Map.of());
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        recordAction(path,late,"CONFIRM",Map.of());
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var completed=rollCall(path,owner);
        assertThat(completed.path("ride_status").asText()).isEqualTo("COMPLETED");
        assertThat(attendee(completed,sweep).path("left_early").asBoolean()).isTrue();
        assertThat(attendee(completed,sweep).path("finished").asBoolean()).isFalse();
        assertThat(rollAction(path,owner,"OPEN_FINISH",completed.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test void rollCallTracksJoinedAndRemovedMembersAndKeepsDisconnectedRidersUnaccountedFor() {
        UUID owner=UUID.randomUUID(), rider=UUID.randomUUID(), joined=UUID.randomUUID();
        String path=rideWithMembers(owner,rider);
        recordAction(path,owner,"ENABLE",Map.of());
        when(auth.getUserByEmail("new@example.com")).thenReturn(Map.of("id",joined.toString()));
        call(HttpMethod.POST,path+"/invite",owner,Map.of("email","new@example.com"));
        var preJoin=rollCall(path,owner);
        assertThat(preJoin.path("members")).hasSize(2);
        assertThat(call(HttpMethod.POST,path+"/participants/"+joined+"/accept",joined,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var newRoster=rollCall(path,owner);
        assertThat(newRoster.path("revision").asLong()).isGreaterThan(preJoin.path("revision").asLong());
        assertThat(attendee(newRoster,joined).path("rsvp").asText()).isEqualTo("UNKNOWN");
        assertThat(rollAction(path,joined,"CONFIRM",preJoin.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        recordAction(path,joined,"CONFIRM",Map.of());
        recordAction(path,rider,"CONFIRM",Map.of());
        recordAction(path,owner,"CONFIRM",Map.of());
        assertThat(call(HttpMethod.POST,path+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        recordAction(path,owner,"OPEN_FINISH",Map.of());
        recordAction(path,owner,"CONFIRM",Map.of());
        recordAction(path,joined,"CONFIRM",Map.of());
        assertThat(call(HttpMethod.DELETE,path+"/participants/"+rider,owner,null).getStatusCode().is2xxSuccessful()).isTrue();
        var pending=rollCall(path,owner);
        assertThat(attendee(pending,rider).path("membership_active").asBoolean()).isFalse();
        assertThat(attendee(pending,rider).path("left_early").asBoolean()).isFalse();
        assertThat(call(HttpMethod.GET,path+"/roll-call",rider,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        recordAction(path,owner,"LEAVE_EARLY",Map.of("user_id",rider,"note","They phoned to confirm they rode home"));
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test void activeRidesCanOptInAtARegroupAndLegacyRidesCanFinishNormally() {
        UUID owner=UUID.randomUUID();
        String path=rideWithMembers(owner);
        assertThat(call(HttpMethod.POST,path+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var checkpoint=recordAction(path,owner,"ENABLE",Map.of());
        assertThat(checkpoint.path("checkpoint_name").asText()).isEqualTo("Current regroup");
        assertThat(attendee(checkpoint,owner).path("departure_confirmed").asBoolean()).isFalse();
        assertThat(rollAction(path,owner,"CONFIRM",Long.MAX_VALUE,Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        String ordinary=rideWithMembers(owner);
        assertThat(call(HttpMethod.POST,ordinary+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,ordinary+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
    }
}
