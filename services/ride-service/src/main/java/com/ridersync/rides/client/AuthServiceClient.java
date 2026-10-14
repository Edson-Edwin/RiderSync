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

    public AuthServiceClient(@Value("${auth-service.url:http://auth-service:8081}") String authServiceUrl) {
        org.springframework.http.client.SimpleClientHttpRequestFactory factory = new org.springframework.http.client.SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(5000);
        this.restTemplate = new RestTemplate(factory);
        this.authServiceUrl = authServiceUrl;
    }

    public Map<String, Object> getUserByEmail(String email) {
        try {
            String url = UriComponentsBuilder.fromHttpUrl(authServiceUrl)
                    .path("/api/v1/internal/users/by-email")
                    .queryParam("email", email)
                    .toUriString();
            
            ResponseEntity<Map> response = restTemplate.getForEntity(url, Map.class);
            return response.getBody();
        } catch (Exception e) {
            log.error("Error fetching user by email from auth-service", e);
            return null;
        }
    }

    public List<Map<String, Object>> getUsersBatch(List<UUID> ids) {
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
                    null,
                    new ParameterizedTypeReference<List<Map<String, Object>>>() {}
            );
            return response.getBody();
        } catch (Exception e) {
            log.error("Error fetching users batch from auth-service", e);
            return List.of();
        }
    }
}
