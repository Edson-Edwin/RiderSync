package com.ridersync.rides;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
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
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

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

@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"JWT_SECRET=test-only-ride-secret-at-least-32-characters", "spring.jpa.hibernate.ddl-auto=validate", "spring.kafka.listener.auto-startup=false", "spring.kafka.bootstrap-servers=127.0.0.1:1"})
@Testcontainers
@SuppressWarnings("null")
public class RideExposureIntegrationTest {
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    private com.ridersync.rides.security.SessionAuthority authority;
    @org.springframework.beans.factory.annotation.Autowired
    private com.ridersync.rides.security.FixtureSessionTokens tokenProvider;

    @org.junit.jupiter.api.BeforeEach void activeFixtureSessions() {
        org.mockito.Mockito.when(authority.current(org.mockito.ArgumentMatchers.anyString())).thenAnswer(call->{
            var identity=tokenProvider.authenticate(call.getArgument(0));
            return identity==null?null:new com.ridersync.rides.security.SessionAuthority.Current(identity.userId(),identity.role());
        });
    }

    @Container static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
    }
    @MockitoBean KafkaTemplate<String, String> kafka;
    @MockitoBean GraphHopperClient router;
    @MockitoBean com.ridersync.rides.client.AuthServiceClient auth;
    @Autowired RideParticipantRepository participants;
    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager transactionManager;


    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private RideRepository rideRepository;

    @Autowired com.ridersync.rides.service.ClubSeriesService clubSeries;
    @Autowired com.ridersync.rides.service.ClubService clubMembership;

    @Test
    void riderItineraryChecksRealSourceOwnershipAndNeverCancelsTheOtherLegs() throws Exception {
        var manager=new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource);
        EventTripScenarios.verify(new JdbcTemplate(dataSource),manager);
        assertThat(restTemplate.getForEntity("/api/v1/rides/me/event-trips",String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(restTemplate.getForEntity("/api/v1/rides/me/event-trips/"+UUID.randomUUID(),String.class).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void clubSeriesProtectRouteTemplatesAndKeepWeeklyExceptionsIndependent() {
        when(auth.getUsersBatch(anyList())).thenAnswer(call -> call.<List<UUID>>getArgument(0).stream()
                .map(id -> Map.<String,Object>of("id",id.toString(),"full_name","Test rider","is_verified",true,"is_active",true))
                .toList());
        var transactions = new TransactionTemplate(transactionManager);
        ClubSeriesScenarios.verify(clubSeries, clubMembership, new JdbcTemplate(dataSource), transactions);
    }

    @Test
    void clubOfficerCanRespondPrivatelyAndReporterCanReadTheResponseOverHttp() {
        UUID owner = UUID.randomUUID(), rider = UUID.randomUUID(), observer = UUID.randomUUID();
        when(auth.getUsersBatch(anyList())).thenAnswer(call -> call.<List<UUID>>getArgument(0).stream()
                .map(id -> Map.<String,Object>of("id", id.toString(), "full_name", "Club rider",
                        "is_verified", true, "is_active", true)).toList());
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL", Boolean.class))) {
            for (var id : List.of(owner, rider, observer)) {
                db.update("INSERT INTO auth_schema.users(id,email,hashed_password,is_verified) VALUES(?,?,'unused',true)",
                        id, id+"@example.test");
            }
        }
        var created = call(HttpMethod.POST, "/clubs", owner, Map.of("name", "Club "+owner, "request_id", UUID.randomUUID()));
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        String club = "/clubs/" + created.getBody().get("id").asText();
        for (UUID member : List.of(rider, observer)) {
            assertThat(call(HttpMethod.POST, club+"/membership/request", member, null).getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(call(HttpMethod.POST, club+"/members/"+member+"/approve", owner, null).getStatusCode()).isEqualTo(HttpStatus.OK);
        }
        String reports = club+"/incidents", report = reports+"/"+UUID.randomUUID();
        assertThat(call(HttpMethod.PUT, report, rider, Map.of("category","NEAR_MISS","description","Missed signal",
                "subject_id",observer,"reviewer_id",owner)).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(call(HttpMethod.GET, reports, observer, null).getBody().size()).isZero();
        assertThat(call(HttpMethod.PUT, report+"/response", owner, Map.of("response","I have reviewed the report."))
                .getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        var received = call(HttpMethod.GET, reports, rider, null);
        assertThat(received.getHeaders().getCacheControl()).contains("no-store");
        assertThat(received.getBody().at("/0/reviewer_id").asText()).isEqualTo(owner.toString());
        assertThat(received.getBody().at("/0/response").asText()).isEqualTo("I have reviewed the report.");
        assertThat(received.getBody().at("/0/responded_at").isTextual()).isTrue();
    }

    @Test
    void eventDirectoryRequiresBothCurrentApprovalsAndConfirmedAttendance() {
        EventGroupScenarios.verify(new JdbcTemplate(dataSource));
    }

    @Test
    void optionalDevicePushHonorsCurrentMembershipConsentAndAcknowledgment() {
        var transactions = new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource));
        com.ridersync.rides.push.RidePushDeliveryTest.verify(new JdbcTemplate(dataSource), transactions);
    }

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

    private ResponseEntity<JsonNode> publish(UUID actor, String key, Object body) {
        var requestHeaders = headers(actor);
        requestHeaders.set("Idempotency-Key", key);
        return restTemplate.exchange("/api/v1/rides", HttpMethod.POST,
                new HttpEntity<>(body, requestHeaders), JsonNode.class);
    }

    @Test void publicationRetryAfterCommittedResponseLossReturnsTheOriginalRide() throws Exception {
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(10, 15));
        UUID actor = UUID.randomUUID();
        String key = UUID.randomUUID().toString();
        var body = draft("Lost response " + key);
        body.put("privacy", "PRIVATE");
        byte[] json = mapper.writeValueAsBytes(body);
        var server = java.net.URI.create(restTemplate.getRootUri());

        // The first client sends a real request and never reads the response. Prove the
        // transaction committed from a separate connection before closing its socket.
        try (var socket = new java.net.Socket(server.getHost(), server.getPort())) {
            var output = socket.getOutputStream();
            String requestHeaders = "POST /api/v1/rides HTTP/1.1\r\nHost: " + server.getAuthority()
                    + "\r\nAuthorization: " + headers(actor).getFirst("Authorization")
                    + "\r\nIdempotency-Key: " + key + "\r\nContent-Type: application/json"
                    + "\r\nContent-Length: " + json.length + "\r\nConnection: close\r\n\r\n";
            output.write(requestHeaders.getBytes(StandardCharsets.US_ASCII));
            output.write(json);
            output.flush();
            await().atMost(Duration.ofSeconds(10)).until(() -> db.queryForObject(
                    "select count(*) from rides_schema.rides where creator_id=?", Integer.class, actor) == 1);
        }

        UUID committed = db.queryForObject("select id from rides_schema.rides where creator_id=?", UUID.class, actor);
        var retry = publish(actor, key, body);
        assertThat(retry.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(retry.getBody().path("id").asText()).isEqualTo(committed.toString());
        assertThat(retry.getHeaders().getCacheControl()).contains("no-store");
        assertThat(publish(actor, key, draft("Changed title")).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(db.queryForObject("select count(*) from rides_schema.waypoints where ride_id=?", Integer.class, committed)).isEqualTo(2);
        assertThat(db.queryForObject("select count(*) from rides_schema.ride_participants where ride_id=?", Integer.class, committed)).isOne();
        assertThat(db.queryForObject("select count(*) from rides_schema.ride_outbox where aggregate_key=?", Integer.class, committed.toString())).isOne();
        verify(router, times(1)).calculateRoute(anyList());

        var other = publish(UUID.randomUUID(), key, body);
        assertThat(other.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(other.getBody().path("id").asText()).isNotEqualTo(committed.toString());
        UUID successor = UUID.randomUUID();
        db.update("update rides_schema.rides set creator_id=? where id=?", successor, committed);
        var transferred = publish(actor, key, body);
        assertThat(transferred.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(transferred.getBody().has("join_code")).isFalse();
        assertThat(call(HttpMethod.DELETE, "/" + committed, successor, null).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(publish(actor, key, body).getStatusCode()).isEqualTo(HttpStatus.GONE);
        assertThat(db.queryForObject("select count(*) from rides_schema.rides where creator_id=?", Integer.class, actor)).isZero();
    }

    @Test void concurrentPublicationCommitsOnceAndAnInvalidKeyNeverFallsBackToLegacyCreation() throws Exception {
        UUID actor = UUID.randomUUID();
        String key = UUID.randomUUID().toString();
        var body = draft("Concurrent ride");
        for (String invalid : List.of("", "invalid", "1-1-1-1-1")) {
            assertThat(publish(actor, invalid, body).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        var concurrentRouting = new java.util.concurrent.CyclicBarrier(2);
        when(router.calculateRoute(anyList())).thenAnswer(mock -> {
            concurrentRouting.await(10, TimeUnit.SECONDS);
            return new GraphHopperClient.RouteCalculationResult(10, 15);
        });
        var first = CompletableFuture.supplyAsync(() -> publish(actor, key, body));
        var second = CompletableFuture.supplyAsync(() -> publish(actor, key, body));
        var firstResponse = first.get(15, TimeUnit.SECONDS);
        var secondResponse = second.get(15, TimeUnit.SECONDS);
        assertThat(firstResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(secondResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(secondResponse.getBody().path("id")).isEqualTo(firstResponse.getBody().path("id"));
        assertThat(db.queryForObject("select count(*) from rides_schema.rides where creator_id=?", Integer.class, actor)).isOne();
    }

    private Map<String, Object> draft(String title) {
        return new java.util.HashMap<>(Map.of("title", title, "waypoints", List.of(
                Map.of("sequence_order", 0, "location_name", "Start", "latitude", 9.9, "longitude", 76.2),
                Map.of("sequence_order", 1, "location_name", "Finish", "latitude", 10.0, "longitude", 76.3))));
    }

    @Test void privateDraftPreservesPartialInputsAndRejectsStaleDevicesAndUnknownFields() {
        UUID owner = UUID.randomUUID(), other = UUID.randomUUID();
        String path = "/me/draft";
        assertThat(restTemplate.getForEntity("/api/v1/rides" + path, String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var empty = call(HttpMethod.GET, path, owner, null);
        assertThat(empty.getBody().get("revision").longValue()).isZero();
        assertThat(empty.getBody().get("draft").isNull()).isTrue();
        assertThat(empty.getBody().get("updated_at").isNull()).isTrue();
        var stops = List.of(Map.of("id","home","name","Home"), Map.of("id","via","name","Tea","latitude",9.0),
                Map.of("id","return","name","Home"));
        var input = Map.of("expected_revision",0,"draft",Map.of("waypoints",stops,"departure_date","2026-",
                "briefing",Map.of("participant_cap","-"),"cover_upload_pending",true));
        var saved = call(HttpMethod.PUT,path,owner,input);
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(saved.getHeaders().getCacheControl()).contains("no-store");
        assertThat(saved.getBody().at("/draft/waypoints/1/name").asText()).isEqualTo("Tea");
        assertThat(saved.getBody().at("/draft/waypoints/2/name").asText()).isEqualTo("Home");
        assertThat(saved.getBody().at("/draft/departure_date").asText()).isEqualTo("2026-");
        assertThat(call(HttpMethod.GET,path,other,null).getBody().get("draft").isNull()).isTrue();
        assertThat(call(HttpMethod.PUT,path,owner,input).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,"?draft_revision=1&draft_request_id=" + UUID.randomUUID(),owner,draft("Interrupted cover"))
                .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        for (var invalid : List.of(Map.of("creator_id",other),Map.of("briefing",Map.of("token","bad")),
                Map.of("waypoints",List.of(Map.of("longitude",181))),Map.of("image_url","data:image/png;base64,abc"))) {
            assertThat(call(HttpMethod.PUT,path,owner,Map.of("expected_revision",1,"draft",invalid)).getStatusCode())
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }
        assertThat(call(HttpMethod.DELETE,path + "?expected_revision=0",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var discarded = call(HttpMethod.DELETE,path + "?expected_revision=1",owner,null);
        assertThat(discarded.getBody().get("draft").isNull()).isTrue();
        assertThat(discarded.getBody().get("revision").longValue()).isEqualTo(2L);
        assertThat(call(HttpMethod.PUT,path,owner,input).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,"?draft_revision=&draft_request_id=",owner,draft("Empty guard")).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        verifyNoInteractions(router);
    }

    @Test void syncedDraftSupportsPastedHttpsPhotosAndRiderSyncMediaWithoutCredentials() {
        UUID owner = UUID.randomUUID();
        String path = "/me/draft";
        String uploaded = "/api/v1/media/files/0123456789abcdef0123456789abcdef.webp";
        long revision = 0;
        for (String url : List.of("https://images.example.in/trips/tea-ride.jpg?width=1200&crop=centre#view", uploaded,
                "http://localhost:8000" + uploaded)) {
            var save = call(HttpMethod.PUT,path,owner,Map.of("expected_revision",revision,
                    "draft",Map.of("title","Ride home", "image_url",url)));
            assertThat(save.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(save.getBody().at("/draft/image_url").asText()).isEqualTo(url);
            revision++;
        }
        for (String url : List.of("https://rider:secret@images.example.in/cover", "https://rider@images.example.in/cover",
                "data:image/png;base64,abc","blob:https://images.example.in/photo","//images.example.in/cover","https://")) {
            assertThat(call(HttpMethod.PUT,path,owner,Map.of("expected_revision",revision,"draft",Map.of("image_url",url)))
                    .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        var unsafe = draft("Unsafe photo");
        unsafe.put("image_url","data:image/png;base64,abc");
        assertThat(call(HttpMethod.POST,"?draft_revision=" + revision + "&draft_request_id=" + UUID.randomUUID(),owner,unsafe)
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var pending = call(HttpMethod.PUT,path,owner,Map.of("expected_revision",revision,
                "draft",Map.of("title","Keep the edited title","cover_upload_pending",true,"image_url","")));
        assertThat(pending.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(pending.getBody().at("/draft/title").asText()).isEqualTo("Keep the edited title");
        verifyNoInteractions(router);
    }

    @Test void publicClubDirectoryDoesNotExposeRosterAndModerationLeavesRideAttendanceIntact() {
        UUID owner=UUID.randomUUID(), applicant=UUID.randomUUID(), invitee=UUID.randomUUID();
        String name="Hill riders "+owner;
        when(auth.getUsersBatch(anyList())).thenAnswer(call-> {
            List<UUID> ids=call.getArgument(0);
            return ids.stream().map(id->Map.<String,Object>of("id",id,"is_active",true,"is_verified",true,"full_name","Rider "+id)).toList();
        });
        when(auth.getUserByEmail("Club@example.test")).thenReturn(Map.of("id",invitee,"email","Club@example.test","full_name","Guest member","is_active",true,"is_verified",true));
        long ridesBefore=rideRepository.count();
        var create=Map.of("request_id",UUID.randomUUID(),"name",name);
        var club=call(HttpMethod.POST,"/clubs",owner,create).getBody();
        String path="/clubs/"+club.get("id").asText();
        assertThat(call(HttpMethod.POST,"/clubs",owner,create).getBody().path("id")).isEqualTo(club.get("id"));
        var publicList=restTemplate.getForEntity("/api/v1/rides/clubs?q="+owner,JsonNode.class);
        assertThat(publicList.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(publicList.getBody().at("/clubs/0/name").asText()).isEqualTo(name);
        assertThat(publicList.getBody().at("/clubs/0").has("members")).isFalse();
        assertThat(restTemplate.getForEntity("/api/v1/rides"+path,JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.POST,path+"/membership/request",applicant,null).getBody().path("members").size()).isZero();
        assertThat(call(HttpMethod.POST,path+"/members/"+applicant+"/approve",invitee,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,path+"/members/"+applicant+"/approve",owner,null).getBody().path("members").size()).isEqualTo(2);
        assertThat(call(HttpMethod.POST,path+"/members/"+applicant+"/promote",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,path+"/invites",applicant,Map.of("email","Club@example.test")).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,"/clubs/me",invitee,null).getBody().at("/clubs/0/my_status").asText()).isEqualTo("INVITED");
        assertThat(call(HttpMethod.POST,path+"/membership/accept",invitee,null).getBody().path("members").size()).isEqualTo(3);
        assertThat(call(HttpMethod.PUT,path+"/preferences",invitee,Map.of("frequency","MUTED")).getBody().path("notification_frequency").asText()).isEqualTo("MUTED");
        assertThat(call(HttpMethod.POST,path+"/members/"+invitee+"/remove",applicant,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path,invitee,null).getBody().path("members").size()).isZero();
        assertThat(call(HttpMethod.POST,path+"/membership/request",invitee,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,path+"/membership/dissolve",owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var offered=call(HttpMethod.POST,path+"/members/"+applicant+"/transfer",owner,null).getBody();
        assertThat(offered.path("my_role").asText()).isEqualTo("OWNER");
        assertThat(offered.path("transfer_offered_to").asText()).isEqualTo(applicant.toString());
        assertThat(db.queryForObject("SELECT rides_schema.club_ownership_blocks_deletion(?)",Boolean.class,owner)).isTrue();
        org.junit.jupiter.api.Assertions.assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
                () -> db.queryForObject("SELECT rides_schema.remove_club_account(?)",Object.class,owner));
        assertThat(call(HttpMethod.GET,path,owner,null).getBody().path("my_role").asText()).isEqualTo("OWNER");
        assertThat(call(HttpMethod.GET,path,applicant,null).getBody().path("my_ownership_offer").asBoolean()).isTrue();
        assertThat(call(HttpMethod.POST,path+"/membership/decline-transfer",applicant,null).getBody().path("my_role").asText()).isEqualTo("ORGANIZER");
        assertThat(call(HttpMethod.POST,path+"/membership/accept-transfer",applicant,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        call(HttpMethod.POST,path+"/members/"+applicant+"/transfer",owner,null);
        assertThat(call(HttpMethod.POST,path+"/membership/accept-transfer",applicant,null).getBody().path("my_role").asText()).isEqualTo("OWNER");
        assertThat(db.queryForObject("SELECT rides_schema.club_ownership_blocks_deletion(?)",Boolean.class,owner)).isFalse();
        assertThat(call(HttpMethod.POST,path+"/membership/leave",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,path+"/membership/dissolve",applicant,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(rideRepository.count()).isEqualTo(ridesBefore);
    }

    @Test void criticalRideEditIsVersionedAndOnlyAcceptedReadersCanAcknowledgeOrReceiveReminders() {
        UUID owner=UUID.randomUUID(), friend=UUID.randomUUID(), stranger=UUID.randomUUID(), coLeader=UUID.randomUUID();
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(12,30));
        var body=draft("Sunday");
        var saved=call(HttpMethod.POST,"",owner,body).getBody();
        UUID ride=UUID.fromString(saved.get("id").asText());
        var path="/"+ride;
        for(var user:List.of(friend,coLeader)) {
            participants.saveAndFlush(RideParticipant.builder().rideId(ride).userId(user)
                    .role(user.equals(friend)?"RIDER":"CO_LEADER").status("ACCEPTED").build());
        }
        body.put("title","Renamed ride");
        assertThat(call(HttpMethod.PUT,path,owner,body).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path+"/updates",owner,null).getBody().get("updates").size()).isZero();
        body.put("departure_mode","IMMEDIATE");
        body.put("waypoints",List.of(Map.of("sequence_order",0,"location_name","New gate","latitude",9.91,"longitude",76.2),
                Map.of("sequence_order",1,"location_name","Finish","latitude",10.0,"longitude",76.3)));
        assertThat(call(HttpMethod.PUT,path,owner,body).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path+"/updates",stranger,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(restTemplate.getForEntity("/api/v1/rides"+path+"/updates",String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var feed=call(HttpMethod.GET,path+"/updates",friend,null);
        assertThat(feed.getBody().at("/updates/0/version").asLong()).isEqualTo(1);
        assertThat(feed.getBody().at("/updates/0/changes").toString()).contains("DEPARTURE","MEETING_POINT","New gate","Start");
        assertThat(feed.getBody().at("/updates/0/needs_ack").asBoolean()).isTrue();
        assertThat(feed.getBody().get("recipients").size()).isZero();
        var ack=path+"/updates/1/ack";
        assertThat(call(HttpMethod.POST,ack,friend,Map.of()).getBody().at("/updates/0/acknowledged").asBoolean()).isTrue();
        assertThat(call(HttpMethod.POST,ack,friend,Map.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
        var remind=path+"/updates/1/remind";
        var key=Map.of("request_id",UUID.randomUUID());
        assertThat(call(HttpMethod.POST,remind,friend,key).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,remind,coLeader,key).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,remind,coLeader,key).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,remind,owner,Map.of("request_id",UUID.randomUUID())).getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        var reminded=db.queryForList("SELECT payload::jsonb->>'userId' FROM rides_schema.ride_outbox WHERE aggregate_key=? AND payload::jsonb->>'eventType'='RIDE_UPDATE_REMINDER'",
                String.class,ride.toString());
        assertThat(reminded).containsExactlyInAnyOrder(owner.toString(),coLeader.toString());
        assertThat(db.queryForObject("SELECT count(*) FROM rides_schema.ride_update_push_queue WHERE ride_id=? AND version=1",
                Integer.class,ride)).isEqualTo(2);
        var late=UUID.randomUUID();
        participants.saveAndFlush(RideParticipant.builder().rideId(ride).userId(late).role("RIDER").status("REQUESTED").build());
        assertThat(call(HttpMethod.GET,path+"/updates",late,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        db.update("UPDATE rides_schema.ride_participants SET status='ACCEPTED' WHERE ride_id=? AND user_id=?",ride,late);
        assertThat(call(HttpMethod.GET,path+"/updates",late,null).getBody().at("/updates/0/needs_ack").asBoolean()).isTrue();
        var reason=Map.of("reason","Flooded road");
        assertThat(call(HttpMethod.POST,path+"/cancel",friend,reason).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var cancelled=call(HttpMethod.POST,path+"/cancel",coLeader,reason);
        assertThat(cancelled.getBody().at("/updates/0/kind").asText()).isEqualTo("CANCELLED");
        assertThat(cancelled.getBody().at("/updates/0/changes").toString()).contains("Flooded road");
        assertThat(call(HttpMethod.POST,path+"/cancel",coLeader,reason).getBody().at("/updates/0/version").asLong()).isEqualTo(2);
        assertThat(call(HttpMethod.POST,ack,friend,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,friend);
        assertThat(call(HttpMethod.GET,path+"/updates",friend,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.DELETE,path,owner,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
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
        var initialRevision=call(HttpMethod.GET,path+"/membership",owner,null).getBody().get("chat_revision").longValue();
        for (String status : List.of("INVITED", "REJECTED")) {
            invited.setStatus(status);
            participants.saveAndFlush(invited);
            var membership = call(HttpMethod.GET, path + "/membership", guest, null).getBody();
            assertThat(membership.path("member").booleanValue()).isFalse();
            assertThat(membership.path("status").asText()).isEqualTo(status);
            assertThat(membership.hasNonNull("chat_revision")).isFalse();
            var currentRevision=call(HttpMethod.GET,path+"/membership",owner,null).getBody().get("chat_revision").longValue();
            if("REJECTED".equals(status)) assertThat(currentRevision).isGreaterThan(initialRevision);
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
    @Autowired com.fasterxml.jackson.databind.ObjectMapper mapper;

    private ResponseEntity<JsonNode> patchBriefing(String path, UUID actor, String updated, Object fields) throws Exception {
        var request=java.net.http.HttpRequest.newBuilder(java.net.URI.create(restTemplate.getRootUri()+"/api/v1/rides"+path+"/briefing"))
                .header("Authorization",headers(actor).getFirst("Authorization")).header("Content-Type","application/json")
                .method("PATCH",java.net.http.HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(Map.of("expected_updated_at",updated,"briefing",fields)))).build();
        var reply=java.net.http.HttpClient.newHttpClient().send(request,java.net.http.HttpResponse.BodyHandlers.ofString());
        return ResponseEntity.status(reply.statusCode()).body(mapper.readTree(reply.body()));
    }

    @Test void structuredBriefingsPersistOnListsAndPrivatePreviewsAndRejectInvalidOrStaleEdits() throws Exception {
        UUID owner=UUID.randomUUID(), stranger=UUID.randomUUID();
        var req=draft("Beginner breakfast loop");
        String future=java.time.OffsetDateTime.now(java.time.ZoneOffset.ofHoursMinutes(5,30)).plusDays(3).withNano(0).toString();
        String later=java.time.OffsetDateTime.parse(future).plusHours(4).toString();
        req.put("scheduled_at",future);
        for(var bad : List.of(Map.of("experience_level","FAST"),Map.of("pace_policy","RACE"),Map.of("terrain",""),Map.of("participant_cap",0),
                Map.of("participant_cap",2.5),Map.of("approval_policy","AUTO"),Map.of("pillion_policy","MAYBE"),Map.of("required_gear","x".repeat(301)),
                Map.of("estimated_return_at",future),Map.of("estimated_return_at","2031-01-01T10:00:00"),Map.of("unknown",true))) {
            req.put("briefing",bad);
            assertThat(call(HttpMethod.POST,"",owner,req).getStatusCode()).as(bad.toString()).isEqualTo(HttpStatus.BAD_REQUEST);
        }
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(12,20));
        req.put("briefing",Map.of("experience_level","NEW_RIDER_FRIENDLY","pace_policy","REGROUP_AT_STOPS","terrain","MIXED","estimated_return_at",later,
                "participant_cap",4,"approval_policy","APPROVAL_REQUIRED","pillion_policy","WELCOME","required_gear","Helmet and gloves"));
        var created=call(HttpMethod.POST,"",owner,req);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        var original=created.getBody();
        String path="/"+original.path("id").asText(), stamp=original.path("updated_at").asText();
        var publicDetails=call(HttpMethod.GET,path,stranger,null).getBody();
        assertThat(publicDetails.path("briefing")).isEqualTo(original.path("briefing"));
        assertThat(call(HttpMethod.GET,"?search=breakfast",stranger,null).getBody().toString()).contains("REGROUP_AT_STOPS");
        assertThat(patchBriefing(path,stranger,stamp,Map.of("terrain","PAVED")).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var patch=new java.util.HashMap<String,Object>();
        patch.put("required_gear",null); patch.put("terrain","PAVED");
        var edited=patchBriefing(path,owner,stamp,patch);
        assertThat(edited.getStatusCode()).as(edited.toString()).isEqualTo(HttpStatus.OK);
        assertThat(edited.getBody().path("briefing").path("required_gear").isNull()).isTrue();
        assertThat(edited.getBody().path("briefing").path("participant_cap").asInt()).isEqualTo(4);
        assertThat(patchBriefing(path,owner,stamp,Map.of("participant_cap",5)).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        req.put("privacy","PRIVATE");
        var privateRide=call(HttpMethod.POST,"",owner,req).getBody();
        String code=privateRide.path("join_code").asText();
        var preview=call(HttpMethod.GET,"/code/"+code,stranger,null);
        assertThat(preview.getBody().path("briefing")).isEqualTo(privateRide.path("briefing"));
        assertThat(preview.getBody().path("participant_count").asInt()).isEqualTo(1);
        assertThat(preview.getBody().has("join_code")).isFalse();
    }

    @Test void concurrentPublicJoinsRespectCapAndPromoteInQueueOrderOnRelease() throws Exception {
        UUID owner=UUID.randomUUID(), a=UUID.randomUUID(), b=UUID.randomUUID(), c=UUID.randomUUID(), stranger=UUID.randomUUID();
        String path=rideWithMembers(owner);
        UUID ride=UUID.fromString(path.substring(1));
        db.update("UPDATE rides_schema.rides SET privacy='PUBLIC',participant_cap=2 WHERE id=?",ride);
        var users=List.of(a,b,c);
        var futures=users.stream().map(user -> CompletableFuture.supplyAsync(()->call(HttpMethod.POST,path+"/join",user,null))).toList();
        var replies=new java.util.HashMap<UUID,String>();
        for(int i=0;i<futures.size();i++) {
            var reply=futures.get(i).get(8,TimeUnit.SECONDS);
            assertThat(reply.getStatusCode()).isEqualTo(HttpStatus.OK);
            replies.put(users.get(i),reply.getBody().path("status").asText());
        }
        assertThat(replies.values()).containsExactlyInAnyOrder("ACCEPTED","WAITLISTED","WAITLISTED");
        UUID admitted=replies.keySet().stream().filter(u -> replies.get(u).equals("ACCEPTED")).findFirst().orElseThrow();
        var queue=new java.util.TreeMap<Integer,UUID>();
        for(var user:users) if (!user.equals(admitted)) {
            var membership=call(HttpMethod.GET,path+"/membership",user,null).getBody();
            assertThat(membership.path("member").asBoolean()).isFalse();
            queue.put(membership.path("queue_position").asInt(),user);
            assertThat(call(HttpMethod.GET,path+"/participants",user,null).getBody()).hasSize(2);
            assertThat(call(HttpMethod.POST,path+"/join",user,null).getBody().path("status").asText()).isEqualTo("WAITLISTED");
        }
        assertThat(queue.keySet()).containsExactly(1,2);
        assertThat(call(HttpMethod.GET,path+"/participants",admitted,null).getBody()).hasSize(2);
        assertThat(call(HttpMethod.GET,path+"/participants",owner,null).getBody()).hasSize(4);
        assertThat(call(HttpMethod.GET,path+"/participants",stranger,null).getBody()).hasSize(2);
        var details=call(HttpMethod.GET,path,owner,null).getBody();
        assertThat(details.path("participant_count").asInt()).isEqualTo(2);
        assertThat(patchBriefing(path,owner,details.path("updated_at").asText(),Map.of("participant_cap",1)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(call(HttpMethod.POST,path+"/leave",admitted,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path+"/membership",queue.get(1),null).getBody().path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(call(HttpMethod.GET,path+"/membership",queue.get(2),null).getBody().path("queue_position").asInt()).isEqualTo(1);
        var cleared=new java.util.HashMap<String,Object>(); cleared.put("participant_cap",null);
        var uncapped=patchBriefing(path,owner,details.path("updated_at").asText(),cleared);
        assertThat(uncapped.getStatusCode()).as(uncapped.toString()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path+"/membership",queue.get(2),null).getBody().path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(db.queryForObject("""
                SELECT count(*) FROM rides_schema.ride_outbox
                WHERE aggregate_key=? AND payload::json->>'userId'=?
                  AND payload::json->>'eventType'='PARTICIPANT_JOINED'
                """, Integer.class, ride.toString(), queue.get(2).toString())).isEqualTo(1);
    }

    @Test void privateRequestsInvitationsAndWaitlistedRidersRespectIdentityApprovalAndCapacity() throws Exception {
        UUID owner=UUID.randomUUID(), coleader=UUID.randomUUID(), applicant=UUID.randomUUID(), friend=UUID.randomUUID(), late=UUID.randomUUID();
        String path=rideWithMembers(owner,coleader);
        UUID ride=UUID.fromString(path.substring(1));
        String code=UUID.randomUUID().toString().substring(0,8);
        db.update("UPDATE rides_schema.rides SET join_code=?,participant_cap=2,approval_policy='APPROVAL_REQUIRED' WHERE id=?",code,ride);
        db.update("UPDATE rides_schema.ride_participants SET role='CO_LEADER' WHERE ride_id=? AND user_id=?",ride,coleader);
        assertThat(call(HttpMethod.POST,path+"/join",applicant,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,"/join-by-code/"+code,applicant,null).getBody().path("status").asText()).isEqualTo("REQUESTED");
        var own=call(HttpMethod.GET,"/invitations/me",applicant,null).getBody();
        assertThat(own.get(0).path("ride_id").asText()).isEqualTo(ride.toString());
        assertThat(own.get(0).path("status").asText()).isEqualTo("REQUESTED");
        assertThat(call(HttpMethod.POST,path+"/participants/"+applicant+"/accept",applicant,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,path+"/participants/"+applicant+"/accept",friend,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var approved=call(HttpMethod.POST,path+"/participants/"+applicant+"/accept",coleader,null);
        assertThat(approved.getBody().path("status").asText()).isEqualTo("WAITLISTED");
        when(auth.getUserByEmail("invite@example.com")).thenReturn(Map.of("id",friend.toString()));
        assertThat(call(HttpMethod.POST,path+"/invite",owner,Map.of("email","invite@example.com")).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,path+"/participants/"+friend+"/accept",friend,null).getBody().path("status").asText()).isEqualTo("WAITLISTED");
        assertThat(call(HttpMethod.GET,"/invitations/me",friend,null).getBody().get(0).path("queue_position").asInt()).isEqualTo(2);
        assertThat(call(HttpMethod.GET,path,friend,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.GET,path+"/participants",friend,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST,"/join-by-code/"+code,late,null).getBody().path("status").asText()).isEqualTo("REQUESTED");
        assertThat(call(HttpMethod.DELETE,path+"/participants/"+coleader,owner,null).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(call(HttpMethod.GET,path+"/membership",applicant,null).getBody().path("status").asText()).isEqualTo("ACCEPTED");
        var result=patchBriefing(path,owner,call(HttpMethod.GET,path,owner,null).getBody().path("updated_at").asText(),Map.of("approval_policy","OPEN","participant_cap",3));
        assertThat(result.getStatusCode()).as(result.toString()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,path+"/membership",friend,null).getBody().path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(call(HttpMethod.GET,path+"/membership",late,null).getBody().path("status").asText()).isEqualTo("WAITLISTED");
        assertThat(call(HttpMethod.POST,path+"/leave",late,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.GET,"/invitations/me",late,null).getBody()).isEmpty();
    }
    private ResponseEntity<JsonNode> rejoinAction(String path, UUID actor, String action, long revision, Map<String,?> fields) {
        var body=new java.util.HashMap<String,Object>(fields);
        body.put("action",action); body.put("revision",revision);
        return call(HttpMethod.POST,path+"/rejoin/actions",actor,body);
    }

    private JsonNode planFor(JsonNode state, UUID rider) {
        for(var plan: state.path("plans")) if (rider.toString().equals(plan.path("user_id").asText())) return plan;
        throw new AssertionError("No rejoin plan for "+rider);
    }

    private UUID savedStop(String path, int sequence, String name, double lat, double lon) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO rides_schema.waypoints(id,ride_id,sequence_order,location_name,latitude,longitude) VALUES (?,?,?,?,?,?)",
                id,UUID.fromString(path.substring(1)),sequence,name,lat,lon);
        return id;
    }

    @Test void separateRidersAgreeOnlyToTheCurrentFixedStopAndOfflineAcknowledgmentCannotReviveIt() throws Exception {
        UUID owner=UUID.randomUUID(), lead=UUID.randomUUID(), a=UUID.randomUUID(), b=UUID.randomUUID(), stranger=UUID.randomUUID();
        String path=rideWithMembers(owner,lead,a,b);
        UUID ride=UUID.fromString(path.substring(1)), start=savedStop(path,0,"Meet at gate",12.2,77.1), next=savedStop(path,1,"Rest stop",12.4,77.5);
        db.update("UPDATE rides_schema.ride_participants SET role='CO_LEADER' WHERE ride_id=? AND user_id=?",ride,lead);
        assertThat(rejoinAction(path,a,"REQUEST",0,Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST,path+"/start",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST,path+"/join",stranger,null).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.GET,path+"/rejoin",stranger,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(restTemplate.getForEntity("/api/v1/rides"+path+"/rejoin",JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(rejoinAction(path,a,"PROPOSE",0,Map.of("user_id",a,"waypoint_id",start)).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var request=rejoinAction(path,a,"REQUEST",0,Map.of("note","I missed departure")).getBody();
        assertThat(planFor(request,a).path("latitude").isNull()).isTrue();
        long seen=request.path("revision").asLong();
        assertThat(rejoinAction(path,lead,"PROPOSE",seen,Map.of("user_ids",List.of(a,stranger),"waypoint_id",start)).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(planFor(call(HttpMethod.GET,path+"/rejoin",owner,null).getBody(),a).path("status").asText()).isEqualTo("REQUESTED");
        var proposal=rejoinAction(path,lead,"PROPOSE",seen,Map.of("user_ids",List.of(a,b),"waypoint_id",start,"note","Wait at the fixed gate")).getBody();
        assertThat(proposal.path("candidates")).hasSize(2);
        assertThat(proposal.path("plans")).hasSize(2);
        assertThat(planFor(proposal,b).path("longitude").asDouble()).isEqualTo(77.1);
        assertThat(call(HttpMethod.GET,path+"/rejoin",a,null).getBody().path("plans")).hasSize(1);
        assertThat(rejoinAction(path,owner,"ACCEPT",proposal.path("revision").asLong(),Map.of("user_id",a)).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        long shared=proposal.path("revision").asLong();
        var r1=CompletableFuture.supplyAsync(()->rejoinAction(path,a,"ACCEPT",shared,Map.of()));
        var r2=CompletableFuture.supplyAsync(()->rejoinAction(path,b,"DECLINE",shared,Map.of("note","I will stay here")));
        var first=r1.get(8,TimeUnit.SECONDS); var second=r2.get(8,TimeUnit.SECONDS);
        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(second.getStatusCode()).isEqualTo(HttpStatus.OK);
        var agreed=planFor(first.getBody(),a);
        assertThat(agreed.path("proposed_at")).isEqualTo(planFor(proposal,a).path("proposed_at"));
        assertThat(agreed.path("note").asText()).isEqualTo("Wait at the fixed gate");
        assertThat(planFor(second.getBody(),b).path("response_note").asText()).isEqualTo("I will stay here");
        var revised=rejoinAction(path,owner,"PROPOSE",agreed.path("revision").asLong(),Map.of("user_id",a,"waypoint_id",next)).getBody();
        var current=planFor(revised,a);
        assertThat(current.path("status").asText()).isEqualTo("PROPOSED");
        assertThat(current.path("id")).isEqualTo(agreed.path("id"));
        assertThat(current.path("stop_name").asText()).isEqualTo("Rest stop");
        assertThat(rejoinAction(path,a,"ARRIVE",agreed.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(rejoinAction(path,a,"ACCEPT",shared,Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(rejoinAction(path,a,"ARRIVE",current.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var accepted=rejoinAction(path,a,"ACCEPT",current.path("revision").asLong(),Map.of()).getBody();
        var arrived=rejoinAction(path,a,"ARRIVE",accepted.path("revision").asLong(),Map.of()).getBody();
        assertThat(planFor(arrived,a).path("status").asText()).isEqualTo("ARRIVED");
        var fresh=rejoinAction(path,a,"REQUEST",arrived.path("revision").asLong(),Map.of()).getBody();
        assertThat(planFor(fresh,a).path("id")).isNotEqualTo(agreed.path("id"));
        assertThat(rejoinAction(path,a,"CANCEL",fresh.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test void rejoinDestinationSurvivesEquivalentRouteReplacementButNeverFollowsAMovedStop() {
        UUID owner=UUID.randomUUID(), rider=UUID.randomUUID(), co=UUID.randomUUID();
        String path=rideWithMembers(owner,rider,co);
        UUID ride=UUID.fromString(path.substring(1)), stop=savedStop(path,0,"Start",9.9,76.2);
        savedStop(path,1,"Finish",10.0,76.3);
        db.update("UPDATE rides_schema.ride_participants SET role='CO_LEADER' WHERE ride_id=? AND user_id=?",ride,co);
        call(HttpMethod.POST,path+"/start",owner,null);
        String foreignRide=rideWithMembers(owner);
        UUID foreignPoint=savedStop(foreignRide,0,"Other ride",20,70);
        assertThat(rejoinAction(path,co,"PROPOSE",0,Map.of("user_id",rider,"waypoint_id",foreignPoint)).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        var offer=rejoinAction(path,co,"PROPOSE",0,Map.of("user_id",rider,"waypoint_id",stop)).getBody();
        var agreed=rejoinAction(path,rider,"ACCEPT",offer.path("revision").asLong(),Map.of()).getBody();
        long agreedRevision=agreed.path("revision").asLong();
        when(router.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(12,20));
        var edit=draft("Club ride");
        assertThat(call(HttpMethod.PUT,path,owner,edit).getStatusCode()).isEqualTo(HttpStatus.OK);
        var same=call(HttpMethod.GET,path+"/rejoin",rider,null).getBody();
        assertThat(planFor(same,rider).path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(same.path("revision").asLong()).isEqualTo(agreedRevision);
        edit.put("waypoints",List.of(Map.of("sequence_order",0,"location_name","Moved start","latitude",9.95,"longitude",76.25),
                Map.of("sequence_order",1,"location_name","Finish","latitude",10.0,"longitude",76.3)));
        assertThat(call(HttpMethod.PUT,path,owner,edit).getStatusCode()).isEqualTo(HttpStatus.OK);
        var cancelled=call(HttpMethod.GET,path+"/rejoin",rider,null).getBody();
        assertThat(planFor(cancelled,rider).path("status").asText()).isEqualTo("CANCELLED");
        assertThat(planFor(cancelled,rider).path("latitude").asDouble()).isEqualTo(9.9);
        assertThat(rejoinAction(path,rider,"ARRIVE",agreedRevision,Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        String replacement=cancelled.path("candidates").get(0).path("id").asText();
        db.update("UPDATE rides_schema.ride_participants SET role='RIDER' WHERE ride_id=? AND user_id=?",ride,co);
        assertThat(rejoinAction(path,co,"PROPOSE",cancelled.path("revision").asLong(),Map.of("user_id",rider,"waypoint_id",replacement)).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        var pending=rejoinAction(path,owner,"PROPOSE",cancelled.path("revision").asLong(),Map.of("user_ids",List.of(rider,co),"waypoint_id",replacement)).getBody();
        assertThat(pending.path("plans")).hasSize(2);
        assertThat(call(HttpMethod.DELETE,path+"/participants/"+rider,owner,null).getStatusCode().is2xxSuccessful()).isTrue();
        assertThat(call(HttpMethod.GET,path+"/rejoin",rider,null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(planFor(call(HttpMethod.GET,path+"/rejoin",owner,null).getBody(),rider).path("status").asText()).isEqualTo("CANCELLED");
        assertThat(call(HttpMethod.POST,path+"/end",owner,null).getStatusCode()).isEqualTo(HttpStatus.OK);
        var closed=call(HttpMethod.GET,path+"/rejoin",co,null).getBody();
        assertThat(closed.path("ride_status").asText()).isEqualTo("COMPLETED");
        assertThat(planFor(closed,co).path("status").asText()).isEqualTo("CANCELLED");
        assertThat(rejoinAction(path,co,"ACCEPT",closed.path("revision").asLong(),Map.of()).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test void exactFamilyPointRequiresAnActiveInviteAndNeverRevivesAfterMembershipLoss() {
        UUID source=UUID.randomUUID(), viewer=UUID.randomUUID(), stranger=UUID.randomUUID(), key=UUID.randomUUID();
        String ridePath=rideWithMembers(UUID.randomUUID(),source,stranger);
        UUID ride=UUID.fromString(ridePath.substring(1));
        db.update("UPDATE rides_schema.rides SET status='ACTIVE' WHERE id=?",ride);
        String email="Family+Ride@example.com";
        Map<String,Object> person=Map.of("id",viewer.toString(),"email",email,"is_active",true,"is_verified",true);
        Map<String,Object> rider=Map.of("id",source.toString(),"full_name","Club rider","is_active",true,"is_verified",true);
        when(auth.getUserByEmail(email)).thenReturn(person);
        when(auth.getUsersBatch(anyList())).thenReturn(List.of(person,rider));

        String ownerPath=ridePath+"/family-sharing";
        var body=Map.of("request_id",key,"viewer_emails",List.of(email),"duration_minutes",15);
        var created=call(HttpMethod.POST,ownerPath,source,body);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(created.getBody().get("viewers").get(0).get("id").asText()).isEqualTo(viewer.toString());
        assertThat(call(HttpMethod.POST,ownerPath,source,body).getBody()).isEqualTo(created.getBody());
        assertThat(call(HttpMethod.POST,ownerPath,source,Map.of("request_id",key,"viewer_emails",List.of(email),"duration_minutes",30))
                .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        UUID session=UUID.fromString(created.getBody().get("id").asText());
        String share="/family-shares/"+session, report=ownerPath+"/"+session+"/point";
        assertThat(restTemplate.getForEntity("/api/v1/rides"+share,JsonNode.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.GET,share,stranger,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.GET,share,viewer,null).getBody().get("point").isNull()).isTrue();
        var fix=Map.of("latitude",9.99,"longitude",76.21,"measured_at",java.time.Instant.now().toString());
        assertThat(call(HttpMethod.PUT,report,source,fix).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        var visible=call(HttpMethod.GET,share,viewer,null);
        assertThat(visible.getHeaders().getCacheControl()).contains("no-store");
        assertThat(visible.getBody().get("rider_name").asText()).isEqualTo("Club rider");
        assertThat(visible.getBody().get("point").get("latitude").asDouble()).isEqualTo(9.99);
        var list=call(HttpMethod.GET,"/family-shares",viewer,null).getBody();
        assertThat(list.size()).isOne();
        assertThat(list.toString()).doesNotContain("latitude","longitude","email");
        assertThat(db.queryForObject("SELECT count(*) FROM rides_schema.ride_location_snapshots WHERE ride_id=?",Integer.class,ride)).isZero();

        when(auth.getUsersBatch(anyList())).thenReturn(List.of(rider)); // revoked/deleted external account
        assertThat(call(HttpMethod.GET,share,viewer,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        when(auth.getUsersBatch(anyList())).thenReturn(List.of(person,rider));
        db.update("UPDATE rides_schema.family_share_sessions SET measured_at=now()-interval '40 seconds' WHERE id=?",session);
        assertThat(call(HttpMethod.GET,share,viewer,null).getBody().get("point").isNull()).isTrue();
        var late=Map.of("latitude",1,"longitude",2,"measured_at",java.time.Instant.now().minusSeconds(60).toString());
        assertThat(call(HttpMethod.PUT,report,source,late).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,source);
        db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES(?,?,'ACCEPTED')",ride,source);
        assertThat(call(HttpMethod.GET,share,viewer,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.POST,ownerPath,source,body).getStatusCode()).isEqualTo(HttpStatus.GONE);
        assertThat(call(HttpMethod.GET,ownerPath,source,null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        body=Map.of("request_id",UUID.randomUUID(),"viewer_emails",List.of(email),"duration_minutes",15);
        var next=call(HttpMethod.POST,ownerPath,source,body).getBody().get("id").asText();
        assertThat(call(HttpMethod.DELETE,ownerPath+"/"+next+"/viewers/"+viewer,source,null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(call(HttpMethod.GET,"/family-shares/"+next,viewer,null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.GET,ownerPath,source,null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }
}
