package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.ridersync.rides.domain.StopPlan;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.service.RideService;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.zip.GZIPOutputStream;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class RideMapPilotControllerTest {
    private final RideService rides = mock(RideService.class);
    private final RideMapPilotController pilot = new RideMapPilotController(rides);
    private final ObjectMapper json = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
    private final UUID id = UUID.fromString("9a862a7d-31f1-4b9d-ae8f-48f10cf9f918");
    private final UUID viewer = UUID.fromString("27e65a15-67de-4e1f-97a7-9fc9116cc756");

    RideMapPilotControllerTest() throws IOException {}

    private Map<String, Object> operation(String name) {
        return Map.of("operationName", name, "variables", Map.of("rideId", id.toString()));
    }

    private JsonNode check(UUID actor, String revision) {
        ObjectNode request = conditionalRequest(revision);
        return json.valueToTree(pilot.execute(request, actor));
    }

    private ObjectNode conditionalRequest(String revision) {
        ObjectNode request = json.valueToTree(operation("RideMap"));
        request.putObject("extensions").put("mapRevision", revision);
        return request;
    }

    private int gzipBytes(JsonNode result) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var gzip = new GZIPOutputStream(bytes)) {
            json.writeValue(gzip, result);
        }
        return bytes.size();
    }

    @Test void unchangedPollsReduceTotalRequestAndGzippedResponseBodies() throws IOException {
        var ride = new RideDto.MapRide(id, viewer, "Test ride", "PRIVATE", "ACTIVE", null,
                List.of(RideDto.WaypointResponse.builder().sequenceOrder(0).locationName("Start").build(),
                        RideDto.WaypointResponse.builder().sequenceOrder(1).locationName("End").build()));
        for (int size : List.of(10, 100)) {
            var roster = IntStream.rangeClosed(1, size).mapToObj(i -> {
                var person = new RideDto.ParticipantResponse();
                person.setUserId(new UUID(0, i));
                person.setFullName("Test rider " + i);
                person.setRole(i == 1 ? "LEADER" : "RIDER");
                person.setStatus("ACCEPTED");
                return person;
            }).toList();
            when(rides.mapSnapshot(id, viewer)).thenReturn(new RideService.MapSnapshot(ride, roster, null));
            when(rides.enrichMapProfiles(roster, true)).thenReturn(roster);
            int before = 0, after = 0;
            String revision = "";
            for (int poll = 0; poll < 12; poll++) {
                JsonNode plain = json.valueToTree(operation("RideMap"));
                var conditional = conditionalRequest(revision);
                JsonNode control = json.valueToTree(pilot.execute(plain, viewer));
                JsonNode candidate = json.valueToTree(pilot.execute(conditional, viewer));
                if (poll == 0) assertThat(candidate.get("data")).isEqualTo(control.get("data"));
                else assertThat(candidate.at("/extensions/unchanged").asBoolean()).isTrue();
                before += json.writeValueAsBytes(plain).length + gzipBytes(control);
                after += json.writeValueAsBytes(conditional).length + gzipBytes(candidate);
                revision = candidate.at("/extensions/mapRevision").asText();
            }
            System.out.printf("RideMap fixture riders=%d polls=12 bodyBytesBefore=%d bodyBytesAfter=%d%n", size, before, after);
            assertThat(after).isLessThan(before);
        }
    }

    @Test void revalidatesTheFullMapAndViewerBeforeReturningUnchanged() {
        var person = new RideDto.ParticipantResponse();
        person.setUserId(viewer);
        person.setFullName("Organizer");
        person.setRole("LEADER");
        var waypoint = RideDto.WaypointResponse.builder().sequenceOrder(0)
                .locationName("Test stop").latitude(1.0).longitude(2.0).build();
        var ride = new RideDto.MapRide(id, viewer, "Test ride", "PRIVATE", "ACTIVE", null, List.of(waypoint));
        var roster = List.of(person);
        when(rides.mapSnapshot(eq(id), any())).thenReturn(new RideService.MapSnapshot(ride, roster, null));
        when(rides.enrichMapProfiles(roster, true)).thenReturn(roster);
        var full = check(viewer, "");
        var rev = full.at("/extensions/mapRevision").asText();
        assertThat(rev).hasSize(43);
        assertThat(full.at("/data/participants/0/full_name").asText()).isEqualTo("Organizer");
        var unchanged = check(viewer, rev);
        assertThat(unchanged.at("/extensions/unchanged").booleanValue()).isTrue();
        assertThat(unchanged.at("/extensions/mapRevision").asText()).isEqualTo(rev);
        assertThat(unchanged.get("data").isNull()).isTrue();
        verify(rides, times(2)).mapSnapshot(id, viewer);
        verify(rides, times(2)).enrichMapProfiles(roster, true);
        assertThat(check(UUID.randomUUID(), rev).at("/data/ride/id").asText()).isEqualTo(id.toString());
        person.setAvatarUrl("updated");
        assertThat(check(viewer, rev).at("/data/participants/0/avatar_url").asText()).isEqualTo("updated");
        person.setAvatarUrl(null);
        person.setRole("RIDER");
        assertThat(check(viewer, rev).at("/data/participants/0/role").asText()).isEqualTo("RIDER");
        person.setRole("LEADER");
        waypoint.setLocationName("Changed");
        assertThat(check(viewer, rev).at("/data/ride/waypoints/0/location_name").asText()).isEqualTo("Changed");
        waypoint.setLocationName("Test stop");
        when(rides.enrichMapProfiles(roster, true)).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));
        var failed = check(viewer, rev);
        assertThat(failed.has("extensions")).isFalse();
        assertThat(failed.at("/errors/0/extensions/status").asInt()).isEqualTo(503);
        assertThat(failed.at("/data/ride/id").asText()).isEqualTo(id.toString());
        when(rides.mapSnapshot(id, viewer)).thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));
        var denied = check(viewer, rev);
        assertThat(denied.has("extensions")).isFalse();
        assertThat(denied.at("/data/ride").isNull()).isTrue();
        assertThat(denied.at("/errors/0/extensions/status").asInt()).isEqualTo(403);
    }

    @Test void bothPilotTransportsAreAbsentUnlessExplicitlyEnabled() {
        var context = new ApplicationContextRunner().withInitializer(new ConfigDataApplicationContextInitializer())
                .withBean(RideService.class, () -> rides)
                .withUserConfiguration(RideMapPilotController.class);
        context.run(app -> assertThat(app).doesNotHaveBean(RideMapPilotController.class));
        context.withPropertyValues("ridersync.map-pilot.enabled=true")
                .run(app -> assertThat(app).hasSingleBean(RideMapPilotController.class));
        context.withInitializer(app -> app.getEnvironment().getPropertySources().replace(
                        StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                        new SystemEnvironmentPropertySource(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                                Map.of("RIDERSYNC_MAP_PILOT_ENABLED", "true"))))
                .run(app -> assertThat(app).hasSingleBean(RideMapPilotController.class));
    }

    @Test void registeredDocumentAndRestReturnTheSameRouteIncludingStopMetadata() {
        var waypoint = RideDto.WaypointResponse.builder().id(UUID.randomUUID()).sequenceOrder(0)
                .locationName("Test stop").latitude(1.0).longitude(2.0).isStopover(true)
                .stopPlan(new StopPlan("FUEL", 5, "Water")).build();
        var ride = new RideDto.MapRide(id, viewer, "Test ride", "PUBLIC", "ACTIVE", null, List.of(waypoint));
        when(rides.mapSnapshot(id, viewer)).thenReturn(new RideService.MapSnapshot(ride, List.of(), null));
        var rest = json.valueToTree(pilot.map(id, viewer));
        var graph = json.valueToTree(pilot.execute(json.valueToTree(operation("RideMap")), viewer));
        assertThat(graph.has("errors")).as(graph::toString).isFalse();
        assertThat(graph.at("/data")).isEqualTo(rest);
        assertThat(graph.at("/data/ride/waypoints/0/stop_plan/dwell_minutes").intValue()).isEqualTo(5);
        assertThat(graph.at("/data/participants").isEmpty()).isTrue();
    }

    @Test void failedRosterLeavesReadableRideAndANullRosterWithAFieldError() {
        var ride = new RideDto.MapRide(id, viewer, "Public ride", "PUBLIC", "ACTIVE", null, List.of());
        when(rides.mapSnapshot(id, viewer)).thenReturn(
                new RideService.MapSnapshot(ride, null, new ResponseStatusException(HttpStatus.FORBIDDEN)));
        var rest = json.valueToTree(pilot.map(id, viewer));
        var graph = json.valueToTree(pilot.execute(json.valueToTree(operation("RideMap")), viewer));
        assertThat(graph.at("/data/ride")).isEqualTo(rest.path("ride"));
        assertThat(graph.at("/data/participants").isNull() && rest.path("participants").isNull()).isTrue();
        for (var response : List.of(rest, graph)) {
            assertThat(response.at("/errors/0/path/0").textValue()).isEqualTo("participants");
            assertThat(response.at("/errors/0/extensions/status").intValue()).isEqualTo(403);
        }
    }

    @Test void rejectsUnregisteredDocumentsInvalidVariablesAndAnonymousRequestsBeforeReading() {
        for (var invalid : List.of(operation("Other"), Map.of("query", "{ ride { id } }"),
                Map.of("operationName", "RollCallNames", "variables", Map.of("rideId", id.toString()), "extensions", Map.of("mapRevision", "")),
                Map.of("operationName", "RideMap", "variables", Map.of("rideId", id.toString()), "extensions", Map.of("mapRevision", "bad")),
                Map.of("operationName", "RideMap", "query", "{ ride { id } }", "variables", Map.of("rideId", id.toString())),
                Map.of("operationName", "RideMap", "variables", Map.of("rideId", "1-2-3-4-5")))) {
            assertThatThrownBy(() -> pilot.execute(json.valueToTree(invalid), viewer))
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        assertThatThrownBy(() -> pilot.map(id, null)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> pilot.names(id, null)).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(rides);
    }
}
