package com.ridersync.rides.client;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
            java.net.URI url = UriComponentsBuilder.fromUriString(authServiceUrl)
                    .path("/api/v1/internal/users/by-email")
                    .queryParam("email", "{email}")
                    .encode().buildAndExpand(email).toUri();
            
            ResponseEntity<Map> response = restTemplate.exchange(url, HttpMethod.GET, internalRequest(), Map.class);
            return response.getBody();
        } catch (Exception e) {
            log.warn("Account lookup by email unavailable");
            return null;
        }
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
            return response.getBody();
        } catch (Exception e) {
            log.error("Error fetching users batch from auth-service", e);
            return List.of();
        }
    }

    private org.springframework.http.HttpEntity<Void> internalRequest() {
        org.springframework.http.HttpHeaders headers = new org.springframework.http.HttpHeaders();
        if (!internalToken.isBlank()) headers.set("X-Service-Token", internalToken);
        return new org.springframework.http.HttpEntity<>(headers);
    }
}
