package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import com.ridersync.auth.service.GarageMaintenance;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1")
public class GarageMaintenanceController {
    private static final String BIKE="/users/me/motorcycles/{bike}/maintenance";
    private final GarageMaintenance garage;
    private final byte[] serviceToken;
    private final ObjectMapper json;
    public GarageMaintenanceController(GarageMaintenance garage,ObjectMapper json,@Value("${INTERNAL_API_TOKEN:}") String token) {
        this.garage=garage;
        this.json=json;
        this.serviceToken=token.length()>=32?token.getBytes(StandardCharsets.UTF_8):null;
    }

    @ModelAttribute
    void privateResponse(HttpServletResponse response) {response.setHeader("Cache-Control","private, no-store");}

    @GetMapping(BIKE)
    public GarageMaintenance.Summary get(@AuthenticationPrincipal User user,@PathVariable UUID bike,
            @RequestParam(name="history_page",defaultValue="0") int historyPage,
            @RequestParam(name="reminder_page",defaultValue="0") int reminderPage) {
        return garage.read(user.getId(),bike,historyPage,reminderPage);
    }
    @PutMapping(BIKE+"/history/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void record(@AuthenticationPrincipal User user,@PathVariable UUID bike,@PathVariable UUID id,
            @RequestBody GarageMaintenance.HistoryInput entry) {
        garage.record(user.getId(),bike,id,entry);
    }
    @DeleteMapping(BIKE+"/history/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeEntry(@AuthenticationPrincipal User user,@PathVariable UUID bike,@PathVariable UUID id) {
        garage.removeEntry(user.getId(),bike,id);
    }
    @PutMapping(BIKE+"/reminders/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void schedule(@AuthenticationPrincipal User user,@PathVariable UUID bike,@PathVariable UUID id,
            @RequestBody GarageMaintenance.ReminderInput value) {
        garage.schedule(user.getId(),bike,id,value);
    }
    @DeleteMapping(BIKE+"/reminders/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void dismiss(@AuthenticationPrincipal User user,@PathVariable UUID bike,@PathVariable UUID id) {
        garage.dismiss(user.getId(),bike,id);
    }

    @PostMapping("/internal/users/garage-identities")
    public GarageMaintenance.Identities identities(@RequestHeader(name="X-Service-Token",required=false) String token,
            HttpServletRequest request) throws IOException {
        if(serviceToken==null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        if(token==null || !MessageDigest.isEqual(serviceToken,token.getBytes(StandardCharsets.UTF_8)))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        if(request.getContentLengthLong()>8192) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        byte[] payload=request.getInputStream().readNBytes(8193);
        if(payload.length>8192) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        try {
            return garage.identities(json.readerFor(GarageMaintenance.Batch.class)
                    .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readValue(payload));
        } catch(JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Supply valid owner and motorcycle pairs.");
        }
    }
}
