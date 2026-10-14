package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

/** Deliver auth emails over HTTPS because Render free blocks SMTP. */
@Component
@Profile("render")
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name="app.email.delivery-mode", havingValue="direct", matchIfMissing=true)
public class RenderEmailDelivery {
    private final ObjectMapper json;
    private final RestTemplate client;
    private final String apiKey;
    private final String sender;
    private final String endpoint;

    public RenderEmailDelivery(ObjectMapper json, @Value("${BREVO_API_KEY}") String apiKey,
            @Value("${EMAIL_FROM}") String sender,
            @Value("${EMAIL_API_URL:https://api.brevo.com/v3/smtp/email}") String endpoint) {
        this.json = json;
        this.apiKey = apiKey;
        this.sender = sender;
        this.endpoint = endpoint;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5000);
        factory.setReadTimeout(10000);
        this.client = new RestTemplate(factory);
    }

    public boolean supports(String topic) {
        return "otp.requested".equals(topic) || "password.reset.requested".equals(topic);
    }

    public void send(UUID eventId, String topic, String payload) throws Exception {
        JsonNode data = json.readTree(payload);
        String expiry = data.path("expiresAt").asText();
        if (!expiry.isBlank() && !java.time.Instant.parse(expiry).isAfter(java.time.Instant.now())) return;
        String email = data.path("email").asText();
        String credential = data.path("otp.requested".equals(topic) ? "otp" : "resetToken").asText();
        if (email.isBlank() || credential.isBlank()) {
            throw new IllegalArgumentException("Auth email event is missing required fields");
        }
        String subject = "otp.requested".equals(topic)
                ? "Your RiderSync verification code" : "RiderSync password reset";
        String body = "otp.requested".equals(topic)
                ? "Your verification code is: " + credential + "\nIt expires in 10 minutes."
                : "Your password reset token is: " + credential + "\nIt expires in one hour.";
        Map<String, Object> request = Map.of(
                "sender", Map.of("email", sender, "name", "RiderSync"),
                "to", List.of(Map.of("email", email)),
                "subject", subject, "textContent", body,
                "headers", Map.of("idempotencyKey", eventId.toString()));
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("api-key", apiKey);
        try {
            client.postForEntity(endpoint, new HttpEntity<>(request, headers), String.class);
        } catch (org.springframework.web.client.RestClientException failure) {
            // Provider response bodies can contain credentials; don't persist them.
            if (failure instanceof org.springframework.web.client.RestClientResponseException rejected) {
                if (rejected.getStatusCode().value() == 400) {
                    try {
                        JsonNode result = json.readTree(rejected.getResponseBodyAsString());
                        if ("duplicate_parameter".equals(result.path("code").asText())
                                && result.path("message").asText().toLowerCase(java.util.Locale.ROOT).contains("idempotency")) return;
                    } catch (com.fasterxml.jackson.core.JsonProcessingException ignored) { }
                }
                throw new IllegalStateException("Email provider rejected delivery (HTTP " + rejected.getStatusCode().value() + ")");
            }
            throw new IllegalStateException("Email provider connection failed (" + failure.getClass().getSimpleName() + ")");
        }
    }
}
