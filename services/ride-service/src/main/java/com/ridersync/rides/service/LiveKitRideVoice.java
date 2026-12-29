package com.ridersync.rides.service;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class LiveKitRideVoice {
    public record Room(String name) {}
    public record Participant(String identity) {}
    public record Rooms(List<Room> rooms) {}
    public record Participants(List<Participant> participants) {}

    private final String url;
    private final String issuer;
    private final Algorithm signer;
    private final RestClient client;

    public LiveKitRideVoice(@Value("${LIVEKIT_URL:}") String url,
                           @Value("${LIVEKIT_API_KEY:}") String issuer,
                           @Value("${LIVEKIT_API_SECRET:}") String secret) {
        this.url = url.strip();
        this.issuer = issuer.strip();
        URI endpoint = cloudEndpoint(this.url);
        byte[] key = secret.getBytes(StandardCharsets.UTF_8);
        if (endpoint == null || this.issuer.isEmpty() || key.length < 32) {
            if (!this.url.isEmpty() || !this.issuer.isEmpty() || key.length > 0) {
                LoggerFactory.getLogger(getClass()).warn("Ride voice is disabled because its LiveKit configuration is incomplete or invalid.");
            }
            this.signer = null;
            client = null;
            return;
        }
        this.signer = Algorithm.HMAC256(key);
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2000);
        factory.setReadTimeout(3000);
        client = RestClient.builder().baseUrl("https://" + endpoint.getRawAuthority())
                .requestFactory(factory).build();
    }

    private static URI cloudEndpoint(String value) {
        try {
            URI uri = URI.create(value);
            return "wss".equals(uri.getScheme()) && uri.getHost() != null
                    && uri.getRawUserInfo() == null && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && (uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath())) ? uri : null;
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    public boolean enabled() { return signer != null; }

    public String url() { return url; }

    public String joinToken(String room, String identity, Instant now, Instant expires) {
        return token(identity, Map.of("room", room, "roomJoin", true, "canSubscribe", true,
                "canPublish", true, "canPublishSources", List.of("microphone"), "canPublishData", false), now, expires);
    }

    public List<Room> rooms() {
        var response = call("ListRooms", Map.of(), Map.of("roomList", true), Rooms.class);
        return response == null || response.rooms() == null ? List.of() : response.rooms();
    }

    public List<Participant> participants(String room) {
        var response = call("ListParticipants", Map.of("room", room),
                Map.of("room", room, "roomAdmin", true), Participants.class);
        return response == null || response.participants() == null ? List.of() : response.participants();
    }

    public void remove(String room, String identity) {
        call("RemoveParticipant", Map.of("room", room, "identity", identity,
                        "revoke_token_ts", Instant.now().getEpochSecond()),
                Map.of("room", room, "roomAdmin", true), Void.class);
    }

    public void delete(String room) {
        call("DeleteRoom", Map.of("room", room), Map.of("roomCreate", true), Void.class);
    }

    private <T> T call(String method, Map<String, ?> inputs, Map<String, ?> grant, Class<T> response) {
        var now = Instant.now();
        String authorization = token(null, grant, now, now.plusSeconds(30));
        return client.post().uri("/twirp/livekit.RoomService/{method}", method)
                .headers(headers -> headers.setBearerAuth(authorization))
                .contentType(MediaType.APPLICATION_JSON).body(inputs).retrieve().body(response);
    }

    private String token(String identity, Map<String, ?> grant, Instant now, Instant expires) {
        var token = JWT.create().withIssuer(issuer).withClaim("video", grant)
                .withIssuedAt(now).withNotBefore(now.minusSeconds(5)).withExpiresAt(expires);
        if (identity != null) token.withSubject(identity);
        return token.sign(signer);
    }
}
