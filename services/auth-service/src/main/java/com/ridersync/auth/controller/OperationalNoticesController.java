package com.ridersync.auth.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.auth.domain.User;
import com.ridersync.auth.service.OperationalEmail;
import com.ridersync.auth.service.OperationalNotices;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/notifications")
public class OperationalNoticesController {
    private final OperationalNotices notices;
    private final OperationalEmail email;
    private final ObjectMapper json;
    private final String callbackSecret;
    public OperationalNoticesController(OperationalNotices notices,OperationalEmail email,ObjectMapper json,
            @Value("${BREVO_WEBHOOK_TOKEN:}") String callbackSecret) {
        this.notices=notices; this.email=email; this.json=json; this.callbackSecret=callbackSecret;
    }
    @GetMapping("/me")
    public ResponseEntity<OperationalNotices.Page> history(@AuthenticationPrincipal User user,@RequestParam(defaultValue="0") int page) {
        return privateResponse(notices.history(user.getId(),page));
    }
    @GetMapping("/me/preferences")
    public ResponseEntity<OperationalNotices.Preferences> preferences(@AuthenticationPrincipal User user) {
        return privateResponse(notices.preferences(user.getId()));
    }
    @PostMapping("/me/preferences")
    public ResponseEntity<OperationalNotices.Preferences> save(@AuthenticationPrincipal User user,@RequestBody OperationalNotices.Preferences value) {
        return privateResponse(notices.save(user.getId(),value));
    }
    @GetMapping("/me/matrix")
    public ResponseEntity<OperationalNotices.Matrix> matrix() { return privateResponse(notices.matrix()); }

    @PostMapping("/provider/brevo")
    public ResponseEntity<Void> callback(@RequestHeader(name="Authorization",required=false) String auth,HttpServletRequest request) throws IOException {
        if(callbackSecret.isBlank() || auth==null || !MessageDigest.isEqual(("Bearer "+callbackSecret).getBytes(StandardCharsets.UTF_8),auth.getBytes(StandardCharsets.UTF_8)))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        var data=request.getInputStream().readNBytes(16385);
        if(data.length>16384) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        JsonNode event;
        try { event=json.readTree(data); }
        catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {throw new ResponseStatusException(HttpStatus.BAD_REQUEST);}
        if(event==null || !event.isObject()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        email.callback(event);
        return ResponseEntity.noContent().build();
    }

    private static <T> ResponseEntity<T> privateResponse(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
