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
    private static final org.slf4j.Logger logger = org.slf4j.LoggerFactory.getLogger(RenderEmailDelivery.class);
    private final ObjectMapper json;
    private final RestTemplate client;
    private final String apiKey;
    private final String sender;
    private final String endpoint;
    private final com.ridersync.auth.repository.OtpTokenRepository otpTokens;
    private final org.springframework.security.crypto.password.PasswordEncoder passwords;

    public RenderEmailDelivery(ObjectMapper json, @Value("${BREVO_API_KEY}") String apiKey,
            @Value("${EMAIL_FROM}") String sender,
            @Value("${EMAIL_API_URL:https://api.brevo.com/v3/smtp/email}") String endpoint,
            com.ridersync.auth.repository.OtpTokenRepository otpTokens,
            org.springframework.security.crypto.password.PasswordEncoder passwords) {
        this.json = json;
        this.apiKey = apiKey;
        this.sender = sender;
        this.endpoint = endpoint;
        this.otpTokens = otpTokens;
        this.passwords = passwords;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5000);
        factory.setReadTimeout(10000);
        this.client = new RestTemplate(factory);
    }

    public boolean supports(String topic) {
        return "account.deleted".equals(topic) || "security.login".equals(topic) || "otp.requested".equals(topic) || "password.reset.requested".equals(topic);
    }

    public void send(UUID eventId, String topic, String payload) throws Exception {
        if (!supports(topic)) throw new IllegalArgumentException("Unsupported auth email topic");
        JsonNode data = json.readTree(payload);
        String expiry = data.path("expiresAt").asText();
        if (!expiry.isBlank() && !java.time.Instant.parse(expiry).isAfter(java.time.Instant.now())) {
            logger.warn("Skipping expired auth email event {}; no email sent", eventId);
            return;
        }
        String email = data.path("email").asText();
        String credential = data.path("otp.requested".equals(topic) ? "otp" : "resetToken").asText();
        boolean credentialEmail = "otp.requested".equals(topic) || "password.reset.requested".equals(topic);
        if (email.isBlank() || (credentialEmail && credential.isBlank())) {
            throw new IllegalArgumentException("Auth email event is missing required fields");
        }
        if ("otp.requested".equals(topic)) {
            var current = otpTokens.findByEmail(email);
            if (current.isEmpty() || current.get().isExpired() || current.get().getFailedAttempts() >= 5
                    || !passwords.matches(credential, current.get().getHashedOtp())) {
                logger.info("Skipping superseded or consumed OTP email event {}; no email sent", eventId);
                return;
            }
        }
        String subject = "otp.requested".equals(topic)
                ? "Your RiderSync verification code" : "RiderSync password reset";
        String body = "otp.requested".equals(topic)
                ? "Your verification code is: " + credential + "\nIt expires in 10 minutes."
                : "Your password reset token is: " + credential + "\nIt expires in one hour.";
        if ("security.login".equals(topic)) {
            subject = "New sign-in to RiderSync";
            body = "Your account was signed in at " + data.path("time").asText() + " from " + data.path("device").asText() + ". If this was not you, open RiderSync, change your password and review your active sessions.";
        }
        if ("account.deleted".equals(topic)) {
            subject = "Your RiderSync account was deleted by an administrator";
            body = "A RiderSync administrator has deleted your account. You can no longer sign in or participate in rides using this account. If you believe this was a mistake, contact RiderSync support.";
        }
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
            logger.info("Email provider accepted auth email event {}; inbox delivery is not yet confirmed", eventId);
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
                throw new IllegalStateException("Email provider rejected delivery (HTTP " + rejected.getStatusCode().value()
                        + "): " + rejectionHint(rejected));
            }
            throw new IllegalStateException("Email provider connection failed (" + failure.getClass().getSimpleName() + ")");
        }
    }

    // Never log provider response bodies: they can include recipients or credentials.
    private String rejectionHint(org.springframework.web.client.RestClientResponseException rejected) {
        String code = "";
        String message = "";
        try {
            JsonNode result = json.readTree(rejected.getResponseBodyAsString());
            if (result != null) {
                code = result.path("code").asText();
                message = result.path("message").asText().toLowerCase(java.util.Locale.ROOT);
            }
        } catch (com.fasterxml.jackson.core.JsonProcessingException ignored) { }
        if (message.contains("ip address") && (message.contains("unrecogn") || message.contains("unauthor"))) {
            return "Brevo blocked the sending IP; review Authorized IPs for the Render auth service";
        }
        if ("permission_denied".equals(code)) {
            return "Brevo API key lacks permission; check transactional email sending access";
        }
        return switch (rejected.getStatusCode().value()) {
            case 401 -> "Brevo authentication rejected; check BREVO_API_KEY and Authorized IPs";
            case 403 -> "Brevo access denied; check API key permissions, transactional account activation and Authorized IPs";
            case 400 -> "Brevo rejected email configuration; check EMAIL_FROM is a verified sender and review transactional logs";
            case 402 -> "Brevo email credits unavailable; review account quota";
            case 429 -> "Brevo rate limit reached; delivery will be retried";
            default -> "check Brevo transactional logs and service availability";
        };
    }
}
