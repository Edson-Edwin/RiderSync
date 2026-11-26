package com.ridersync.rides.client;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Component
@SuppressWarnings({"null", "rawtypes", "unchecked"})
public class AuthServiceClient {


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
            java.net.URI url = UriComponentsBuilder.fromUriString(authServiceUrl)
                    .path("/api/v1/internal/users/by-email")
                    .queryParam("email", "{email}")
                    .encode().buildAndExpand(email).toUri();
            
            ResponseEntity<Map> response = restTemplate.exchange(url, HttpMethod.GET, internalRequest(), Map.class);
            return response.getBody();
        } catch (Exception e) {
            if (e instanceof org.springframework.web.client.HttpClientErrorException.NotFound) return null;
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Account directory temporarily unavailable.", e);
        }
    }

    /** Optional display labels should not prevent a rider from reading otherwise authorized information. */
    public List<Map<String,Object>> displayProfiles(List<UUID> ids) {
        try { return getUsersBatch(ids); }
        catch(org.springframework.web.server.ResponseStatusException unavailable) { return List.of(); }
    }

    public List<Map<String, Object>> getUsersBatch(List<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return List.of();
        }
        try {
            String url = UriComponentsBuilder.fromUriString(authServiceUrl)
                    .path("/api/v1/internal/users/batch")
                    .queryParam("ids", ids.stream().map(UUID::toString).collect(Collectors.joining(",")))
                    .toUriString();

            ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange(
                    url,
                    HttpMethod.GET,
                    internalRequest(),
                    new ParameterizedTypeReference<List<Map<String, Object>>>() {}
            );
            if (response.getBody()==null) throw new IllegalStateException("Missing account directory response");
            return response.getBody();
        } catch (Exception e) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Account directory temporarily unavailable.", e);
        }
    }

    private org.springframework.http.HttpEntity<Void> internalRequest() {
        org.springframework.http.HttpHeaders headers = new org.springframework.http.HttpHeaders();
        if (!internalToken.isBlank()) headers.set("X-Service-Token", internalToken);
        return new org.springframework.http.HttpEntity<>(headers);
    }
}
