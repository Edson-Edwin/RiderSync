package com.ridersync.rides.controller;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.service.RideDraftService;
import com.ridersync.rides.service.RideDraftService.Draft;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rides/me/draft")
public class RideDraftController {
    private static final int MAX_REQUEST_BYTES = 65536;
    private static final ObjectMapper INPUT = new ObjectMapper(JsonFactory.builder()
            .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(8).build())
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build())
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private final RideDraftService service;

    public RideDraftController(RideDraftService service) { this.service = service; }

    @GetMapping
    public ResponseEntity<Draft> get(@AuthenticationPrincipal UUID owner) {
        return result(service.get(owner));
    }

    @PutMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Draft> save(@AuthenticationPrincipal UUID owner, HttpServletRequest request) throws IOException {
        byte[] body = request.getInputStream().readNBytes(MAX_REQUEST_BYTES + 1);
        if (body.length > MAX_REQUEST_BYTES) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        try {
            var input = INPUT.readTree(body);
            var expected = input == null ? null : input.get("expected_revision");
            if (input == null || !input.isObject() || input.size() != 2 || !input.has("draft")
                    || expected == null || !expected.isIntegralNumber() || !expected.canConvertToLong()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Provide expected_revision and draft.");
            }
            return result(service.save(owner,expected.longValue(),input.get("draft")));
        } catch (com.fasterxml.jackson.core.JsonProcessingException malformed) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid ride draft.");
        }
    }

    @DeleteMapping
    public ResponseEntity<Draft> discard(@AuthenticationPrincipal UUID owner, @RequestParam("expected_revision") long expected) {
        return result(service.discard(owner,expected));
    }
    private static ResponseEntity<Draft> result(Draft value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
