package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.service.RideService;
import graphql.ExecutionInput;
import graphql.GraphQL;
import graphql.GraphQLError;
import graphql.GraphqlErrorBuilder;
import graphql.ParseAndValidate;
import graphql.execution.DataFetcherResult;
import graphql.execution.preparsed.PreparsedDocumentEntry;
import graphql.schema.DataFetcher;
import graphql.schema.idl.RuntimeWiring;
import graphql.schema.idl.SchemaGenerator;
import graphql.schema.idl.SchemaParser;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

@RestController
@RequestMapping("/api/v1/rides")
@ConditionalOnProperty(name = "ridersync.map-pilot.enabled", havingValue = "true")
public class RideMapPilotController {
    private static final Set<String> OPERATIONS = Set.of("RideMap", "RollCallNames");
    private static final ObjectWriter REVISION_WRITER = new ObjectMapper().writer();
    private final RideService rides;
    private final String document;
    private final GraphQL graph;

    public RideMapPilotController(RideService rides) throws IOException {
        this.rides = rides;
        var types = new SchemaParser().parse(resource("schema.graphqls"));
        var wiring = RuntimeWiring.newRuntimeWiring().type("Query", type -> type
                .dataFetcher("ride", field(env -> env.<QueryRoot>getRoot().snapshot().ride()))
                .dataFetcher("participants", field(env -> {
                    var root = env.<QueryRoot>getRoot();
                    var snapshot = root.snapshot();
                    if (snapshot.rosterError() != null) throw snapshot.rosterError();
                    if (root.preparedRoster() != null) return root.preparedRoster();
                    var selection = env.getSelectionSet();
                    return selection.containsAnyOf("fullName", "avatarUrl")
                            ? rides.enrichMapProfiles(snapshot.participants(), selection.contains("avatarUrl")) : snapshot.participants();
                }))).build();
        var schema = new SchemaGenerator().makeExecutableSchema(types, wiring);
        document = resource("operations.graphql");
        var registered = ParseAndValidate.parseAndValidate(schema, ExecutionInput.newExecutionInput(document).build());
        if (registered.isFailure()) throw new IllegalStateException("Invalid map operations: " + registered.getErrors());
        var parsed = CompletableFuture.completedFuture(new PreparsedDocumentEntry(registered.getDocument()));
        graph = GraphQL.newGraphQL(schema).preparsedDocumentProvider((input, parse) -> parsed).build();
    }

    private static String resource(String file) throws IOException {
        return new ClassPathResource("map-pilot/" + file).getContentAsString(StandardCharsets.UTF_8);
    }

    private record QueryRoot(RideService.MapSnapshot snapshot, RuntimeException failure,
                             List<RideDto.MapParticipant> preparedRoster) {}

    // Hash the entire authorized projection, including ordered stops and fresh profile fields.
    // Stream it to avoid retaining a second JSON payload or a server-side cache of private maps.
    private static String revision(UUID viewer, RideDto.MapRide ride, List<RideDto.MapParticipant> participants) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            REVISION_WRITER.writeValue(new DigestOutputStream(OutputStream.nullOutputStream(), digest),
                    List.of("RideMap-v1", viewer, ride, participants));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest.digest());
        } catch (IOException | NoSuchAlgorithmException unavailable) {
            return null; // Serve the full operation when validation is unavailable.
        }
    }

    // Both branches carry an explicit viewer, including GETs permitted through the public ride route.
    private static void requireViewer(UUID viewer) {
        if (viewer == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to view this ride.");
    }

    private static GraphQLError fieldError(GraphqlErrorBuilder<?> error, RuntimeException cause) {
        int status = cause instanceof ResponseStatusException failure ? failure.getStatusCode().value() : 500;
        return error.message("Ride data unavailable.").extensions(Map.of("status", status)).build();
    }

    private static DataFetcher<?> field(DataFetcher<?> read) {
        return env -> {
            var root = env.<QueryRoot>getRoot();
            try {
                if (root.failure() != null) throw root.failure();
                return read.get(env);
            } catch (RuntimeException failure) {
                return DataFetcherResult.newResult()
                        .error(fieldError(GraphqlErrorBuilder.newError(env), failure)).build();
            }
        };
    }

    @GetMapping("/{id}/map")
    public Map<String, Object> map(@PathVariable UUID id, @AuthenticationPrincipal UUID viewer) {
        requireViewer(viewer);
        var snapshot = rides.mapSnapshot(id, viewer);
        var result = new LinkedHashMap<String, Object>();
        result.put("ride", snapshot.ride());
        try {
            if (snapshot.rosterError() != null) throw snapshot.rosterError();
            result.put("participants", rides.enrichMapProfiles(snapshot.participants(), true).stream()
                    .map(RideDto.MapParticipant::from).toList());
        } catch (RuntimeException failure) {
            result.put("participants", null);
            var error = fieldError(GraphqlErrorBuilder.newError().path(List.of("participants")), failure);
            result.put("errors", List.of(error.toSpecification()));
        }
        return result;
    }

    @GetMapping("/{id}/participant-names")
    public List<RideDto.ParticipantName> names(@PathVariable UUID id, @AuthenticationPrincipal UUID viewer) {
        requireViewer(viewer);
        return rides.enrichMapProfiles(rides.mapRoster(id, viewer), false).stream()
                .map(person -> new RideDto.ParticipantName(person.getUserId(), person.getFullName())).toList();
    }

    @PostMapping("/graphql")
    public Map<String, Object> execute(@RequestBody JsonNode request, @AuthenticationPrincipal UUID viewer) {
        requireViewer(viewer);
        String operation = request.path("operationName").asText("");
        JsonNode variables = request.path("variables");
        var extensions = request.path("extensions");
        var previous = extensions.path("mapRevision");
        boolean conditional = operation.equals("RideMap") && extensions.isObject() && extensions.size() == 1
                && previous.isTextual() && (previous.textValue().isEmpty() || previous.textValue().length() == 43);
        if (!OPERATIONS.contains(operation) || request.size() != (conditional ? 3 : 2) || !variables.isObject()
                || variables.size() != 1 || !variables.path("rideId").isTextual()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expected a registered operation and rideId.");
        }
        String rideId = variables.get("rideId").textValue();
        UUID id;
        try {
            id = UUID.fromString(rideId);
            if (!id.toString().equalsIgnoreCase(rideId)) throw new IllegalArgumentException();
        } catch (IllegalArgumentException malformed) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "rideId must be a UUID.");
        }
        QueryRoot root;
        String current = null;
        try {
            // Finish the database snapshot before a field resolver contacts the profile service.
            var snapshot = operation.equals("RideMap") ? rides.mapSnapshot(id, viewer)
                    : new RideService.MapSnapshot(null, rides.mapRoster(id, viewer), null);
            List<RideDto.MapParticipant> roster = null;
            if (conditional && snapshot.rosterError() == null) {
                try {
                    roster = rides.enrichMapProfiles(snapshot.participants(), true).stream()
                            .map(RideDto.MapParticipant::from).toList();
                    current = revision(viewer, snapshot.ride(), roster);
                } catch (RuntimeException failure) {
                    // Keep the route usable and preserve normal GraphQL field-error semantics.
                    var error = failure instanceof ResponseStatusException known ? known
                            : new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR);
                    snapshot = new RideService.MapSnapshot(snapshot.ride(), null, error);
                }
                if (current != null && current.equals(previous.textValue())) {
                    var unchanged = new LinkedHashMap<String, Object>();
                    unchanged.put("data", null);
                    unchanged.put("extensions", Map.of("mapRevision", current, "unchanged", true));
                    return unchanged;
                }
            }
            root = new QueryRoot(snapshot, null, roster);
        } catch (RuntimeException failure) {
            root = new QueryRoot(null, failure, null);
        }
        var input = ExecutionInput.newExecutionInput(document).operationName(operation)
                .variables(Map.of("rideId", rideId)).root(root).build();
        var result = graph.execute(input).toSpecification();
        if (current == null || result.containsKey("errors")) return result;
        var response = new LinkedHashMap<>(result);
        response.put("extensions", Map.of("mapRevision", current));
        return response;
    }
}
