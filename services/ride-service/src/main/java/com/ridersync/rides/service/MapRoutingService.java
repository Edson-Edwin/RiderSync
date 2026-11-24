package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.util.*;
import java.util.concurrent.Semaphore;

/** Browser/mobile map contract, using the same private provider configuration as rides. */
@Service
public class MapRoutingService {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(MapRoutingService.class);
    private static final Set<String> MOTORCYCLE_CLASSES = Set.of("cruiser", "adventure", "scooter");
    public record Point(Double latitude, Double longitude) {}
    public record Request(List<Point> waypoints,
            @com.fasterxml.jackson.annotation.JsonProperty("vehicle_profile") String vehicleProfile) {}
    private record Cached(long expires, Map<String, Object> value) {}
    private final RestTemplate http;
    private final String provider, routingUrl, routingKey, graphhopperUrl, geocodingUrl, geocodingProvider;
    private final Semaphore upstreamSlots = new Semaphore(8);
    private record UpstreamRequest(URI uri, HttpMethod method, Object body) {}
    private final java.util.concurrent.ConcurrentHashMap<UpstreamRequest, java.util.concurrent.CompletableFuture<JsonNode>> inFlight = new java.util.concurrent.ConcurrentHashMap<>();
    private final Map<String, Cached> cache = Collections.synchronizedMap(new LinkedHashMap<>(256, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Cached> entry) { return size() > 266; }
    });

    public MapRoutingService(@Value("${routing.provider:graphhopper}") String provider,
            @Value("${routing.api-url:https://api.openrouteservice.org}") String routingUrl,
            @Value("${routing.api-key:}") String routingKey,
            @Value("${graphhopper.url:http://graphhopper:8989}") String graphhopperUrl,
            @Value("${geocoding.api-url:https://photon.komoot.io}") String geocodingUrl,
            @Value("${geocoding.provider:photon}") String geocodingProvider) {
        var factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(8000);
        this.http = new RestTemplate(factory);
        // This client uses Jackson 2 tree nodes and constructs its own RestTemplate.
        this.http.getMessageConverters().addFirst(new MappingJackson2HttpMessageConverter());
        this.provider = provider;
        this.routingUrl = routingUrl.replaceAll("/+$", "");
        this.routingKey = routingKey;
        this.graphhopperUrl = graphhopperUrl.replaceAll("/+$", "");
        this.geocodingUrl = geocodingUrl.replaceAll("/+$", "");
        this.geocodingProvider = geocodingProvider;
    }

    public Map<String, Object> calculate(Request request) {
        if (request == null || request.waypoints() == null || request.waypoints().size() < 2 || request.waypoints().size() > 26)
            throw badRequest("Choose between 2 and 26 stops");
        for (Point point : request.waypoints()) {
            if (point == null) throw badRequest("Invalid stop");
            validateCoordinate(point.latitude(), point.longitude());
        }
        String requested = Objects.requireNonNullElse(request.vehicleProfile(), "motorcycle");
        String profile = MOTORCYCLE_CLASSES.contains(requested) ? "motorcycle" : requested;
        String hostedProfile = switch (profile) {
            case "motorcycle", "car", "driving" -> "driving-car";
            case "bike" -> "cycling-regular";
            case "foot" -> "foot-walking";
            default -> throw badRequest("Unsupported vehicle profile");
        };
        boolean hosted = "openrouteservice".equals(provider);
        if (!hosted && !"graphhopper".equals(provider)) throw unavailable("Road routing provider is not configured");
        if (!hosted && (profile.equals("bike") || profile.equals("foot")))
            throw badRequest("This road provider supports the driving profile only.");
        String effective = hosted ? hostedProfile : "car";
        var details = new com.ridersync.rides.dto.RoutingDetails(requested,provider,effective,"road",false);
        String key = "route:" + effective + request.waypoints();
        var cached = cached(key);
        if (cached != null) return described(cached,details);
        JsonNode geometry, summary, instructions;
        double distance, duration;
        List<Map<String, Object>> steps = new ArrayList<>();
        if (hosted) {
            if (routingKey.isBlank()) throw unavailable("Road routing is not configured");
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.set("Authorization", routingKey);
            var coordinates = request.waypoints().stream().map(p -> List.of(p.longitude(), p.latitude())).toList();
            JsonNode response = exchange(URI.create(routingUrl + "/v2/directions/" + hostedProfile + "/geojson"),
                    HttpMethod.POST, new HttpEntity<>(Map.of("coordinates", coordinates), headers));
            JsonNode feature = response.path("features").path(0);
            geometry = feature.path("geometry");
            summary = feature.path("properties").path("summary");
            distance = metric(summary,"distance");
            duration = metric(summary,"duration");
            for (JsonNode segment : feature.path("properties").path("segments"))
                for (JsonNode step : segment.path("steps"))
                    if (step.path("instruction").isTextual()) steps.add(Map.of("text", step.path("instruction").asText(), "interval", step.path("way_points"), "distance_meters", step.path("distance").asDouble(), "duration_seconds", step.path("duration").asDouble()));
        } else {
            var url = UriComponentsBuilder.fromUriString(graphhopperUrl + "/route")
                    .queryParam("profile", effective).queryParam("points_encoded", false);
            for (Point point : request.waypoints()) url.queryParam("point", point.latitude() + "," + point.longitude());
            JsonNode path = exchange(url.build().encode().toUri(), HttpMethod.GET, HttpEntity.EMPTY).path("paths").path(0);
            geometry = path.path("points");
            distance = metric(path,"distance");
            duration = metric(path,"time") / 1000;
            instructions = path.path("instructions");
            for (JsonNode step : instructions)
                if (step.path("text").isTextual()) steps.add(Map.of("text", step.path("text").asText(), "interval", step.path("interval"), "distance_meters", step.path("distance").asDouble(), "duration_seconds", step.path("time").asDouble() / 1000));
        }
        if (!"LineString".equals(geometry.path("type").asText()) || !geometry.path("coordinates").isArray()
                || geometry.path("coordinates").size() < 2 || !Double.isFinite(distance) || distance < 0 || !Double.isFinite(duration) || duration < 0)
            throw unavailable("No road route is available for these stops");
        for (JsonNode coordinate : geometry.path("coordinates")) {
            if (!coordinate.isArray() || coordinate.size() < 2 || !coordinate.get(0).isNumber() || !coordinate.get(1).isNumber())
                throw unavailable("The routing provider returned invalid geometry");
            if (!Double.isFinite(coordinate.get(0).asDouble()) || Math.abs(coordinate.get(0).asDouble()) > 180
                    || !Double.isFinite(coordinate.get(1).asDouble()) || Math.abs(coordinate.get(1).asDouble()) > 90)
                throw unavailable("The routing provider returned invalid coordinates");
        }
        long minutes = Math.max(1, (long) Math.ceil(duration / 60));
        String eta = minutes >= 60 ? minutes / 60 + " hrs " + minutes % 60 + " mins" : minutes + " mins";
        return described(remember(key, Map.of("geometry", geometry, "distance_meters", distance,
                "duration_seconds", duration, "eta_formatted", eta, "instructions", steps, "approximate", false)),details);
    }
    private static double metric(JsonNode record,String field) {
        var value=record.path(field);
        if (!value.isNumber() || !Double.isFinite(value.doubleValue()) || value.doubleValue()<=0)
            throw unavailable("Road distance and travel time are unavailable for these stops");
        return value.doubleValue();
    }
    private static Map<String,Object> described(Map<String,Object> route,com.ridersync.rides.dto.RoutingDetails details) {
        Map<String,Object> response = new LinkedHashMap<>(route);
        response.put("routing",details);
        return response;
    }

    public Map<String, Object> search(String query, Double latitude, Double longitude) {
        if (query == null || query.trim().length() > 200) throw badRequest("Search must contain at most 200 characters");
        if (query.trim().length() < 2) return Map.of("results", List.of(), "hits", List.of());
        var url = UriComponentsBuilder.fromUriString(geocodingUrl + "/api/").queryParam("q", query.trim()).queryParam("limit", 5);
        if (latitude != null || longitude != null) {
            validateCoordinate(latitude, longitude);
            url.queryParam("lat", latitude).queryParam("lon", longitude);
        }
        String key = url.build().encode().toUriString();
        var existing = cached(key);
        if (existing != null) return existing;
        var hosted = UriComponentsBuilder.fromUriString(routingUrl + "/geocode/autocomplete")
                .queryParam("text", query.trim()).queryParam("size", 5);
        if (latitude != null) hosted.queryParam("focus.point.lat", latitude).queryParam("focus.point.lon", longitude);
        List<Map<String, Object>> results = geocode(URI.create(key), hosted.build().encode().toUri());
        return remember(key, Map.of("results", results, "hits", results));
    }

    public Map<String, Object> reverse(Double latitude, Double longitude) {
        validateCoordinate(latitude, longitude);
        var uri = UriComponentsBuilder.fromUriString(geocodingUrl + "/reverse")
                .queryParam("lat", latitude).queryParam("lon", longitude).queryParam("limit", 1).build().encode().toUri();
        var existing = cached(uri.toString());
        if (existing != null) return existing;
        var hosted = UriComponentsBuilder.fromUriString(routingUrl + "/geocode/reverse")
                .queryParam("point.lat", latitude).queryParam("point.lon", longitude).queryParam("size", 1).build().encode().toUri();
        var results = geocode(uri, hosted);
        if (results.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No location found here");
        return remember(uri.toString(), results.get(0));
    }

    private List<Map<String, Object>> geocode(URI photon, URI hosted) {
        if ("openrouteservice".equals(geocodingProvider) && !routingKey.isBlank()) {
            var headers = new HttpHeaders();
            headers.set("Authorization", routingKey);
            headers.set("User-Agent", "RiderSync/1.0");
            try {
                return locations(exchange(hosted, HttpMethod.GET, new HttpEntity<>(headers)));
            } catch (ResponseStatusException failure) {
                if (failure.getStatusCode().value() != 503) throw failure;
                log.warn("Hosted geocoding failed; trying the configured Photon provider");
            }
        }
        try {
            return locations(exchange(photon, HttpMethod.GET, HttpEntity.EMPTY));
        } catch (ResponseStatusException failure) {
            if (failure.getStatusCode().value() != 503) throw failure;
            throw unavailable("Location search is unavailable. Please retry shortly or choose a stop on the map.");
        }
    }

    private List<Map<String, Object>> locations(JsonNode response) {
        if (!response.path("features").isArray()) throw unavailable("Location search returned an invalid response");
        List<Map<String, Object>> results = new ArrayList<>();
        for (JsonNode feature : response.path("features")) {
            JsonNode coordinates = feature.path("geometry").path("coordinates"), properties = feature.path("properties");
            if (!coordinates.isArray() || coordinates.size() < 2 || !coordinates.get(0).isNumber() || !coordinates.get(1).isNumber()) continue;
            double lon = coordinates.get(0).asDouble(), lat = coordinates.get(1).asDouble();
            if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
            var names = new LinkedHashSet<String>();
            for (String field : List.of("name", "street", "city", "state", "country")) {
                String value = properties.path(field).asText("");
                if (!value.isBlank()) names.add(value);
            }
            Map<String, Object> location = new LinkedHashMap<>();
            String label = properties.path("label").asText("");
            location.put("name", !label.isBlank() ? label : names.isEmpty() ? "Selected location" : String.join(", ", names));
            location.put("latitude", lat); location.put("longitude", lon);
            location.put("lat", lat); location.put("lon", lon);
            for (String field : List.of("city", "state", "country")) location.put(field, properties.path(field).asText(""));
            if (((String)location.get("city")).isBlank()) location.put("city", properties.path("locality").asText(""));
            if (((String)location.get("state")).isBlank()) location.put("state", properties.path("region").asText(""));
            results.add(location);
        }
        return results;
    }

    private JsonNode exchange(URI uri, HttpMethod method, HttpEntity<?> body) {
        var key = new UpstreamRequest(uri, method, body.getBody());
        var pending = new java.util.concurrent.CompletableFuture<JsonNode>();
        var shared = inFlight.putIfAbsent(key, pending);
        if (shared != null) {
            try { return shared.join(); }
            catch (java.util.concurrent.CompletionException failed) {
                if (failed.getCause() instanceof RuntimeException cause) throw cause;
                throw unavailable("The map provider is unavailable. Please retry shortly");
            }
        }
        boolean acquired = false;
        try {
            acquired = upstreamSlots.tryAcquire();
            if (!acquired) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Please retry shortly");
            JsonNode response = http.exchange(uri, method, body, JsonNode.class).getBody();
            if (response == null) throw unavailable("The map provider returned an empty response");
            pending.complete(response);
            return response;
        } catch (HttpStatusCodeException error) {
            int status = error.getStatusCode().value();
            log.warn("Map provider request failed (HTTP {})", status);
            String message = switch (status) {
                case 401, 403 -> "Road routing access was denied by the map provider. Please contact support.";
                case 429 -> "The map provider's request limit has been reached. Please retry later.";
                case 400, 404, 422 -> "The map provider could not calculate this request. Check the stops and retry.";
                default -> "The map provider is unavailable. Please retry shortly";
            };
            var failure = unavailable(message);
            pending.completeExceptionally(failure);
            throw failure;
        } catch (RestClientException error) {
            // Never expose provider credentials, URLs, or request coordinates in errors.
            log.warn("Map provider request failed ({})", error.getMostSpecificCause().getClass().getSimpleName());
            var failure = unavailable("The map provider is unavailable. Please retry shortly");
            pending.completeExceptionally(failure);
            throw failure;
        } catch (RuntimeException | Error failure) {
            pending.completeExceptionally(failure);
            throw failure;
        } finally {
            if (acquired) upstreamSlots.release();
            inFlight.remove(key, pending);
        }
    }

    private Map<String, Object> cached(String key) {
        Cached entry = cache.get(key);
        return entry != null && entry.expires() > System.currentTimeMillis() ? entry.value() : null;
    }
    private Map<String, Object> remember(String key, Map<String, Object> value) {
        cache.put(key, new Cached(System.currentTimeMillis() + 120000, value));
        return value;
    }
    private static void validateCoordinate(Double latitude, Double longitude) {
        if (latitude == null || longitude == null || !Double.isFinite(latitude) || !Double.isFinite(longitude)
                || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw badRequest("Invalid coordinates");
    }
    private static ResponseStatusException badRequest(String message) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }
    private static ResponseStatusException unavailable(String message) { return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, message); }
}
