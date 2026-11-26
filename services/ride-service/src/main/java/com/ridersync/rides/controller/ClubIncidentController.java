package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubIncidentService;
import java.util.List;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}/incidents")
public class ClubIncidentController {
    private final ClubIncidentService incidents;
    public ClubIncidentController(ClubIncidentService incidents) { this.incidents=incidents; }
    public record Assignment(UUID reviewerId) {}
    public record Reply(String response) {}

    @GetMapping
    public ResponseEntity<List<ClubIncidentService.Report>> list(@PathVariable UUID club,@AuthenticationPrincipal UUID actor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(incidents.list(club,actor));
    }
    @GetMapping(params="summary=true")
    public ResponseEntity<List<ClubIncidentService.Report>> summaries(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,
            @RequestParam(defaultValue="0") int page) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(incidents.summaries(club,actor,page));
    }
    @GetMapping("/{id}")
    public ResponseEntity<ClubIncidentService.Report> detail(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(incidents.detail(club,actor,id));
    }
    @PutMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void submit(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor,@RequestBody ClubIncidentService.Intake input) {
        incidents.submit(club,actor,id,input);
    }
    @PutMapping("/{id}/reviewer")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reassign(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor,@RequestBody Assignment input) {
        incidents.reassign(club,actor,id,input.reviewerId());
    }
    @PutMapping("/{id}/response")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void respond(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor,@RequestBody Reply input) {
        incidents.respond(club,actor,id,input.response());
    }
}
