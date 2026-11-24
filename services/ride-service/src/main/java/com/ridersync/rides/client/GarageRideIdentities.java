package com.ridersync.rides.client;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Fetch only owner-bound labels from the authoritative garage. Never cache a shared label across reads. */
@Component
public class GarageRideIdentities {
    public record Key(@JsonProperty("owner_id") UUID owner, @JsonProperty("bike_id") UUID bike) {}
    public record Label(String make, String model) {}
    private final URI endpoint;
    private final String token;
    private final ObjectMapper mapper;

    public GarageRideIdentities(@Value("${auth-service.url:http://auth-service:8081}") String origin,
                               @Value("${INTERNAL_API_TOKEN:}") String token, ObjectMapper mapper) {
        URI uri = URI.create(origin);
        if (!Set.of("http","https").contains(uri.getScheme()) || uri.getHost()==null || uri.getRawUserInfo()!=null ||
                uri.getQuery()!=null || uri.getFragment()!=null || !Set.of("","/").contains(uri.getPath()))
            throw new IllegalArgumentException("Auth service must be a configured HTTP origin.");
        this.endpoint = uri.resolve("/api/v1/internal/users/garage-identities");
        this.token = token;
        this.mapper = mapper;
    }

    public Map<Key,Label> lookup(List<Key> keys) {
        if (keys.isEmpty()) return Map.of();
        if (keys.size()>50) throw new IllegalArgumentException("Garage lookup page too large.");
        if (token.length()<32) throw unavailable();
        var requested = Set.copyOf(keys);
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection)endpoint.toURL().openConnection();
            connection.setRequestMethod("POST");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(2000);
            connection.setReadTimeout(4000);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("X-Service-Token",token);
            connection.setRequestProperty("Content-Type","application/json");
            byte[] query = mapper.writeValueAsBytes(Map.of("items",keys));
            connection.setFixedLengthStreamingMode(query.length);
            try (var out=connection.getOutputStream()) { out.write(query); }
            if (connection.getResponseCode()!=200 || connection.getContentLengthLong()>131072) throw unavailable();
            try (var input=connection.getInputStream()) {
                byte[] bytes = input.readNBytes(131073);
                if (bytes.length>131072) throw unavailable();
                var body = mapper.readTree(bytes);
                var items = body==null ? null : body.get("items");
                if (items==null || !items.isArray() || items.size()>keys.size()) throw unavailable();
                Map<Key,Label> labels = new HashMap<>();
                for (var row : items) {
                    var key = new Key(UUID.fromString(row.path("owner_id").asText()),UUID.fromString(row.path("bike_id").asText()));
                    if (!requested.contains(key) || !row.path("make").isTextual() || !row.path("model").isTextual()) throw unavailable();
                    var label = new Label(row.get("make").textValue(),row.get("model").textValue());
                    if (label.make().isBlank() || label.model().isBlank() || labels.put(key,label)!=null) throw unavailable();
                }
                return Map.copyOf(labels);
            }
        } catch (IOException | IllegalArgumentException failure) {
            throw unavailable();
        } finally {
            if (connection!=null) connection.disconnect();
        }
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"Garage is temporarily unavailable. Try again, or choose another bike option.");
    }
}
