package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Unfinished editor fields have a different contract from a publishable ride. */
final class RideDraftFields {
    static final int MAX_BYTES = 65536;
    private static final Set<String> ROOT = Set.of("title","description","privacy","vehicle_profile",
            "departure_mode","departure_date","departure_time","scheduled_at","briefing","waypoints",
            "image_url","cover_upload_pending","send_invites","step");
    private static final Set<String> BRIEFING = Set.of("experience_level","pace_policy","terrain","pillion_policy",
            "approval_policy","participant_cap","estimated_return_at","required_gear");
    private static final Set<String> STOP = Set.of("id","name","latitude","longitude","stop_plan");
    private static final Set<String> PLAN = Set.of("kind","dwell_minutes","facilities");

    static String encode(JsonNode draft) {
        keys(draft, ROOT);
        draft.fields().forEachRemaining(field -> {
            var value = field.getValue();
            if (value.isNull()) return;
            switch (field.getKey()) {
                case "briefing" -> editorFields(value, BRIEFING);
                case "waypoints" -> {
                    if (!value.isArray() || value.size() > 25) throw invalid();
                    value.forEach(RideDraftFields::stop);
                }
                case "cover_upload_pending","send_invites" -> { if (!value.isBoolean()) throw invalid(); }
                case "step" -> { if (!value.isIntegralNumber() || !value.canConvertToInt()
                        || value.intValue() < 1 || value.intValue() > 2) throw invalid(); }
                case "image_url" -> image(value);
                case "description" -> text(value, 10000);
                case "title" -> text(value, 512);
                default -> text(value, 128);
            }
        });
        String json = draft.toString();
        if (json.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) throw invalid();
        return json;
    }

    private static void stop(JsonNode stop) {
        keys(stop, STOP);
        stop.fields().forEachRemaining(field -> {
            var value = field.getValue();
            if (value.isNull()) return;
            switch (field.getKey()) {
                case "latitude","longitude" -> {
                    int limit = "latitude".equals(field.getKey()) ? 90 : 180;
                    if (!value.isNumber() || !Double.isFinite(value.doubleValue())
                            || Math.abs(value.doubleValue()) > limit) throw invalid();
                }
                case "stop_plan" -> editorFields(value, PLAN);
                case "id" -> text(value, 128);
                default -> text(value, 512);
            }
        });
    }

    private static void editorFields(JsonNode fields, Set<String> allowed) {
        keys(fields, allowed);
        fields.fields().forEachRemaining(field -> {
            var value = field.getValue();
            if (value.isNull()) return;
            if (Set.of("participant_cap","dwell_minutes").contains(field.getKey()) && value.isIntegralNumber()) {
                if (!value.canConvertToLong()) throw invalid();
            } else {
                text(value, 1024);
            }
        });
    }

    private static void keys(JsonNode object, Set<String> allowed) {
        if (object == null || !object.isObject()) throw invalid();
        object.fieldNames().forEachRemaining(key -> { if (!allowed.contains(key)) throw invalid(); });
    }

    private static void text(JsonNode value, int limit) {
        if (!value.isTextual() || value.textValue().length() > limit || value.textValue().indexOf(0) >= 0) throw invalid();
    }

    private static void image(JsonNode value) {
        text(value, 2048);
        validateImageUrl(value.textValue());
    }

    static void validateImageUrl(String url) {
        if (url == null || url.isEmpty()) return;
        if (url.length() > 2048) throw invalid();
        try {
            var uri = URI.create(url);
            if (uri.getRawUserInfo() != null || uri.getPort() > 65535) throw invalid();
            if ("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null) return;
            // Media uploads can also return a root-relative URL or the HTTP
            // gateway URL on local deployments.
            boolean mediaOrigin = (uri.getScheme() == null && uri.getRawAuthority() == null)
                    || ("http".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null);
            if (mediaOrigin && uri.getRawPath() != null
                    && uri.getRawPath().matches("/api/v1/media/files/[a-f0-9]{32}\\.(jpg|png|webp)")) return;
        } catch (IllegalArgumentException invalidUri) {
            throw invalid();
        }
        throw invalid();
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or oversized ride draft fields.");
    }
    private RideDraftFields() {}
}
