package com.ridersync.rides.security;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.net.http.HttpClient;
import java.sql.SQLException;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

@Component
public class SessionAuthority {
    public record Current(@JsonProperty("user_id") UUID userId, String role) {}

    private final RestTemplate client;
    private final String endpoint;
    private final Optional<DatabaseSessionLookup> database;

    public SessionAuthority(@Value("${auth-service.url:${AUTH_SERVICE_URL:http://auth-service:8081}}") String origin,
            Optional<DatabaseSessionLookup> database) {
        this.database = database;
        var http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(1500))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        var requests = new JdkClientHttpRequestFactory(http);
        requests.setReadTimeout(Duration.ofSeconds(3));
        this.client = new RestTemplate(requests);
        this.endpoint = origin.replaceAll("/+$", "") + "/api/v1/auth/session-identity";
    }

    public Current current(String jwt, UUID verifiedSubject) {
        if (database.isPresent()) {
            try {
                return database.get().current(jwt, verifiedSubject);
            } catch (DataAccessException failure) {
                // During an additive rollout the Auth migration can still be pending.
                if (!(failure.getMostSpecificCause() instanceof SQLException sql
                        && ("42883".equals(sql.getSQLState()) || "3F000".equals(sql.getSQLState())))) {
                    throw new RestClientException("Session authority storage unavailable");
                }
            }
        }
        return currentFromAuth(jwt);
    }

    private Current currentFromAuth(String jwt) {
        var headers = new HttpHeaders();
        headers.setBearerAuth(jwt);
        try {
            var result = client.exchange(endpoint, HttpMethod.GET, new HttpEntity<>(headers), Current.class);
            var identity = result.getBody();
            if (!result.getStatusCode().is2xxSuccessful() || identity == null || identity.userId() == null) {
                throw new RestClientException("Invalid session authority response");
            }
            return identity;
        } catch (HttpClientErrorException.Unauthorized | HttpClientErrorException.Forbidden rejected) {
            return null;
        }
    }
}
