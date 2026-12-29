package com.ridersync.rides.client;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Component
@SuppressWarnings({"null", "rawtypes", "unchecked"})
public class AuthServiceClient {

    private static final Logger log = LoggerFactory.getLogger(AuthServiceClient.class);
    private final RestTemplate restTemplate;
    private final String authServiceUrl;
    @Value("${INTERNAL_API_TOKEN:}")
    private String internalToken = "";

    public AuthServiceClient(@Value("${auth-service.url:http://auth-service:8081}") String authServiceUrl) {
        org.springframework.http.client.SimpleClientHttpRequestFactory factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(5000); // Bound downstream failure; clients retry after a cold start.
        this.restTemplate = new RestTemplate(factory);
        this.authServiceUrl = authServiceUrl;
    }

    public Map<String, Object> getUserByEmail(String email) {
        try {
            var uri = UriComponentsBuilder.fromHttpUrl(authServiceUrl)
                    .path("/api/v1/internal/users/by-email")
                    .queryParam("email", "{email}")
                    .encode()
                    .buildAndExpand(email)
                    .toUri();
            var response = restTemplate.exchange(uri, HttpMethod.GET, internalRequest(), Map.class);
            var user = response.getBody();
            if (response.getStatusCode().is2xxSuccessful() && user != null && user.get("id") instanceof String id) {
                UUID.fromString(id);
                return user;
            }
        } catch (HttpClientErrorException.NotFound missing) {
            return null;
        } catch (RestClientException | IllegalArgumentException unavailable) {
            // The directory exception may include the recipient's email or lookup URL.
        }
        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Rider directory is temporarily unavailable.");
    }

    public List<Map<String, Object>> getUsersBatch(List<UUID> ids) {
        try {
            return getUsersBatchForMap(ids);
        } catch (ResponseStatusException unavailable) {
            log.warn("Bulk profile lookup unavailable");
            return List.of();
        }
    }

    public List<Map<String, Object>> getUsersBatchForMap(List<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        try {
            String url = UriComponentsBuilder.fromHttpUrl(authServiceUrl)
                    .path("/api/v1/internal/users/batch")
                    .queryParam("ids", ids.stream().map(UUID::toString).collect(Collectors.joining(",")))
                    .toUriString();

            ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange(
                    url,
                    HttpMethod.GET,
                    internalRequest(),
                    new ParameterizedTypeReference<List<Map<String, Object>>>() {}
            );
            if (response.getBody() != null) return response.getBody();
        } catch (RestClientException unavailable) {
            // Downstream exceptions can contain the lookup URL and profile IDs.
        }
        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Ride profiles are temporarily unavailable.");
    }

    private org.springframework.http.HttpEntity<Void> internalRequest() {
        org.springframework.http.HttpHeaders headers = new org.springframework.http.HttpHeaders();
        if (!internalToken.isBlank()) headers.set("X-Service-Token", internalToken);
        return new org.springframework.http.HttpEntity<>(headers);
    }
}
