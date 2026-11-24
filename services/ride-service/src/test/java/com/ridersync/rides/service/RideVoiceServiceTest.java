package com.ridersync.rides.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;

class RideVoiceServiceTest {
    private static final String SECRET = "fake-test-signing-secret-with-32-bytes";
    private final UUID ride = UUID.randomUUID();
    private final UUID rider = UUID.randomUUID();
    private final JdbcTemplate db = mock(JdbcTemplate.class);

    @Test
    void acceptsOnlyCurrentRidersAndIssuesBoundedMicrophoneOnlyGrant() {
        var service = new RideVoiceService(db, new LiveKitRideVoice("wss://pilot.livekit.cloud", "test-issuer", SECRET));
        when(db.queryForObject(anyString(), eq(Boolean.class), eq(ride), eq(rider))).thenReturn(true, false);

        var grant = service.join(ride, rider);
        var claims = Jwts.parser().verifyWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)))
                .build().parseSignedClaims(grant.token()).getPayload();
        assertThat(claims.getIssuer()).isEqualTo("test-issuer");
        assertThat(claims.getSubject()).isEqualTo(rider.toString());
        assertThat(Duration.between(claims.getIssuedAt().toInstant(), claims.getExpiration().toInstant()))
                .isEqualTo(Duration.ofSeconds(90));
        assertThat(claims.get("video")).isEqualTo(Map.of("room", RideVoiceService.ROOM_PREFIX + ride,
                "roomJoin", true, "canSubscribe", true, "canPublish", true,
                "canPublishSources", List.of("microphone"), "canPublishData", false));
        assertThat(grant.toString()).doesNotContain(grant.token());

        assertThatThrownBy(() -> service.join(ride, rider)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void staysDisabledWithMissingOrUnsafeCloudConfiguration() {
        var service = new RideVoiceService(db, new LiveKitRideVoice("ws://pilot.livekit.cloud", "test-issuer", SECRET));

        assertThat(service.availability(ride, rider).available()).isFalse();
        assertThatThrownBy(() -> service.join(ride, rider)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        verifyNoInteractions(db);
    }

    @Test
    void removesDepartedRidersAndClosesEndedRoomsWithoutTouchingUnrelatedRooms() {
        var provider = mock(LiveKitRideVoice.class);
        var service = new RideVoiceService(db, provider);
        var currentRoom = RideVoiceService.ROOM_PREFIX + ride;
        var ended = UUID.randomUUID();
        var endedRoom = RideVoiceService.ROOM_PREFIX + ended;
        var removed = UUID.randomUUID().toString();
        var finished = UUID.randomUUID().toString();
        when(provider.rooms()).thenReturn(List.of(new LiveKitRideVoice.Room(currentRoom),
                new LiveKitRideVoice.Room(endedRoom), new LiveKitRideVoice.Room("different-project-room")));
        when(provider.participants(currentRoom)).thenReturn(List.of(
                new LiveKitRideVoice.Participant(rider.toString()), new LiveKitRideVoice.Participant(removed)));
        when(provider.participants(endedRoom)).thenReturn(List.of(new LiveKitRideVoice.Participant(finished)));
        when(db.queryForList(anyString(), eq(UUID.class), eq(ride))).thenReturn(List.of(rider));
        when(db.queryForList(anyString(), eq(UUID.class), eq(ended))).thenReturn(List.of());

        service.reconcileRooms();

        verify(provider).rooms();
        verify(provider).participants(currentRoom);
        verify(provider).remove(currentRoom, removed);
        verify(provider).participants(endedRoom);
        verify(provider).remove(endedRoom, finished);
        verify(provider).delete(endedRoom);
        verifyNoMoreInteractions(provider);
    }

    @Test
    void sharedPostgresRosterRejectsInactivePendingAndUnverifiableAccounts() {
        String url = System.getenv("RIDE_VOICE_TEST_JDBC_URL");
        assumeTrue(url != null && !url.isBlank(), "Use a disposable PostgreSQL database");
        var source = new DriverManagerDataSource(url, System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        var fixture = new JdbcTemplate(source);
        assertThat(fixture.queryForObject("""
                SELECT to_regnamespace('rides_schema') IS NULL AND to_regnamespace('auth_schema') IS NULL
                """, Boolean.class)).as("Use an empty database").isTrue();
        fixture.execute("CREATE SCHEMA auth_schema");
        try {
            fixture.execute("""
                    CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,full_name text NOT NULL,
                        is_active boolean NOT NULL,is_verified boolean NOT NULL DEFAULT true)
                    """);
            Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            UUID owner = UUID.randomUUID();
            UUID pending = UUID.randomUUID();
            for (UUID id : List.of(owner, rider, pending)) {
                fixture.update("INSERT INTO auth_schema.users(id,full_name,is_active) VALUES (?,'Voice fixture',true)", id);
            }
            fixture.update("""
                    INSERT INTO rides_schema.rides(id,creator_id,title,status,privacy,scheduled_at,immediate_departure)
                    VALUES (?,?,'Voice fixture','ACTIVE','PRIVATE',now(),false)
                    """, ride, owner);
            fixture.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES (?,?,'ACCEPTED'), (?,?,'REQUESTED')",
                    ride, rider, ride, pending);
            var service = new RideVoiceService(fixture, new LiveKitRideVoice("wss://pilot.livekit.cloud", "test-issuer", SECRET));
            assertThat(service.availability(ride, owner).available()).isTrue();
            assertThat(service.availability(ride, rider).available()).isTrue();
            assertThat(service.availability(ride, pending).available()).isFalse();
            fixture.update("UPDATE auth_schema.users SET is_active=false WHERE id=?", rider);
            assertThat(service.availability(ride, rider).available()).isFalse();
            fixture.update("UPDATE rides_schema.rides SET status='COMPLETED' WHERE id=?", ride);
            assertThat(service.availability(ride, owner).available()).isFalse();
            fixture.update("UPDATE rides_schema.rides SET status='ACTIVE' WHERE id=?", ride);
            fixture.execute("DROP SCHEMA auth_schema CASCADE");
            assertThat(service.availability(ride, owner).available()).isFalse();
        } finally {
            fixture.execute("DROP SCHEMA IF EXISTS rides_schema,auth_schema CASCADE");
        }
    }
}
