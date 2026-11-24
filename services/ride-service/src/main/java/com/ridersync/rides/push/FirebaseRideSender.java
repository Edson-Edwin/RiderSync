package com.ridersync.rides.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.auth.oauth2.GoogleCredentials;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class FirebaseRideSender {
    enum Result { ACCEPTED, UNREGISTERED, RETRY }
    private static final String MESSAGING_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
    private final ObjectMapper json;
    private GoogleCredentials credentials;
    private HttpClient client;

    public FirebaseRideSender(ObjectMapper json) { this.json = json; }

    Result send(String project, String token, UUID ride, long version) throws IOException, InterruptedException {
        if (!project.matches("[a-z0-9][a-z0-9-]{3,61}[a-z0-9]"))
            throw new IOException("Invalid Firebase project configuration");
        if (credentials == null) credentials = GoogleCredentials.getApplicationDefault().createScoped(List.of(MESSAGING_SCOPE));
        credentials.refreshIfExpired();
        if (client == null) client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var uri = URI.create("https://fcm.googleapis.com/v1/projects/" + project + "/messages:send");
        var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(8))
                .header("Authorization", "Bearer " + credentials.getAccessToken().getTokenValue())
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(message(token, ride, version)))).build();
        var response = client.send(request, HttpResponse.BodyHandlers.ofString());
        return classify(response.statusCode(), response.body(), json);
    }

    static Result classify(int status, String body, ObjectMapper json) throws IOException {
        if (status >= 200 && status < 300) return Result.ACCEPTED;
        if (status == 404) {
            for (var detail : json.readTree(body).path("error").path("details"))
                if ("UNREGISTERED".equals(detail.path("errorCode").asText())) return Result.UNREGISTERED;
        }
        return Result.RETRY;
    }

    static Map<String,Object> message(String token, UUID ride, long version) {
        var notice = Map.of("title", "RiderSync", "body", "Open RiderSync to review a ride update.");
        var tag = ride.toString();
        return Map.of("message", Map.of("token", token,
                "data", Map.of("ride_id", tag, "version", Long.toString(version)),
                "android", Map.of("ttl", "900s", "collapse_key", tag, "notification",
                        Map.of("title", notice.get("title"), "body", notice.get("body"), "tag", tag)),
                "apns", Map.of("headers", Map.of("apns-collapse-id", tag, "apns-push-type", "alert",
                        "apns-expiration", Long.toString(Instant.now().plusSeconds(900).getEpochSecond())),
                        "payload", Map.of("aps", Map.of("alert", notice))),
                "webpush", Map.of("headers", Map.of("TTL", "900"))));
    }
}
