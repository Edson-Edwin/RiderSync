package com.ridersync.rental.security;

import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.*;

@Component
public class SessionAuthority {
    public record Current(@com.fasterxml.jackson.annotation.JsonProperty("user_id") UUID userId, String role) {}
    private final RestTemplate client;
    private final String endpoint;

    public SessionAuthority(@Value("${auth-service.url:${AUTH_SERVICE_URL:http://auth-service:8081}}") String origin) {
        var http=HttpClient.newBuilder().connectTimeout(Duration.ofMillis(1500)).followRedirects(HttpClient.Redirect.NEVER).build();
        var requests=new JdkClientHttpRequestFactory(http);
        requests.setReadTimeout(Duration.ofSeconds(3));
        this.client = new RestTemplate(requests);
        this.endpoint = origin.replaceAll("/+$","") + "/api/v1/auth/session-identity";
    }

    public Current current(String jwt) {
        var headers = new HttpHeaders();
        headers.setBearerAuth(jwt);
        try {
            var result=client.exchange(endpoint,HttpMethod.GET,new HttpEntity<>(headers),Current.class);
            var identity=result.getBody();
            if(!result.getStatusCode().is2xxSuccessful() || identity==null || identity.userId()==null) {
                throw new RestClientException("Invalid session authority response");
            }
            return identity;
        } catch (HttpClientErrorException.Unauthorized | HttpClientErrorException.Forbidden rejected) {
            return null;
        }
    }
}
