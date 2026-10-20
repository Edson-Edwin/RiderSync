package com.ridersync.rides.controller;

import com.ridersync.rides.service.MapRoutingService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
public class MapRoutingController {
    private record Window(long minute, int requests) {}
    private final MapRoutingService maps;
    private final Map<String, Window> windows = new LinkedHashMap<>();
    public MapRoutingController(MapRoutingService maps) { this.maps = maps; }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, String>> mapFailure(ResponseStatusException failure) {
        // Only expose our own safe explanations, never provider bodies or URLs.
        return ResponseEntity.status(failure.getStatusCode()).body(Map.of("message",
                Objects.requireNonNullElse(failure.getReason(), "The map service is unavailable. Please retry shortly.")));
    }

    private synchronized void limit(HttpServletRequest request, int maximum) {
        long minute = System.currentTimeMillis() / 60000;
        windows.entrySet().removeIf(entry -> entry.getValue().minute() != minute);
        String key = request.getRemoteAddr() + (maximum == 30 ? ":routes" : ":places");
        Window previous = windows.get(key);
        if ((previous != null && previous.requests() >= maximum) || (previous == null && windows.size() >= 4096))
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many map requests. Retry in a minute");
        windows.put(key, new Window(minute, previous == null ? 1 : previous.requests() + 1));
    }

    @PostMapping("/routing/calculate-route")
    public Map<String, Object> calculate(@RequestBody MapRoutingService.Request body, HttpServletRequest request) {
        limit(request, 30);
        return maps.calculate(body);
    }
    @GetMapping("/geocoding/search")
    public Map<String, Object> search(@RequestParam String q, @RequestParam(required = false) Double lat,
            @RequestParam(required = false) Double lon, HttpServletRequest request) {
        limit(request, 120);
        return maps.search(q, lat, lon);
    }
    @GetMapping("/geocoding/reverse")
    public Map<String, Object> reverse(@RequestParam Double lat, @RequestParam Double lon, HttpServletRequest request) {
        limit(request, 120);
        return maps.reverse(lat, lon);
    }
}
