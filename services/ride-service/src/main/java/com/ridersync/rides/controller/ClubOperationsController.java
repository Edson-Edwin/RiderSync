package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.ridersync.rides.service.ClubDutyService;
import com.ridersync.rides.service.ClubRouteLibraryService;
import com.ridersync.rides.service.ClubService.Duty;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}")
public class ClubOperationsController {
    private final ClubDutyService duties;
    private final ClubRouteLibraryService routes;

    public ClubOperationsController(ClubDutyService duties,ClubRouteLibraryService routes) {
        this.duties=duties;
        this.routes=routes;
    }

    public record Cover(Instant expiresAt) {}

    @GetMapping("/duties")
    ResponseEntity<ClubDutyService.Board> duties(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,
            @RequestParam(required=false) Long before) {
        return data(duties.board(club,actor,before));
    }
    @PutMapping("/duties/{target}/{scope}")
    ResponseEntity<Void> assign(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@PathVariable UUID target,
            @PathVariable Duty scope,@RequestBody Cover body) {
        duties.assign(club,actor,target,scope,body.expiresAt());
        return empty();
    }
    @DeleteMapping("/duties/{target}/{scope}")
    ResponseEntity<Void> revoke(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@PathVariable UUID target,@PathVariable Duty scope) {
        duties.revoke(club,actor,target,scope);
        return empty();
    }
    @GetMapping("/volunteers")
    ResponseEntity<List<ClubDutyService.Volunteer>> tasks(@PathVariable UUID club,@AuthenticationPrincipal UUID actor) {
        return data(duties.volunteers(club,actor));
    }
    @PostMapping("/volunteers")
    ResponseEntity<Void> task(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@RequestBody ClubDutyService.Task input) {
        duties.assignTask(club,actor,input);
        return empty();
    }
    @PutMapping("/volunteers/{task}/complete")
    ResponseEntity<Void> complete(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@PathVariable UUID task) {
        duties.complete(club,actor,task);
        return empty();
    }

    @GetMapping("/routes")
    ResponseEntity<List<ClubRouteLibraryService.Route>> routes(@PathVariable UUID club,@AuthenticationPrincipal UUID actor) {
        return data(routes.list(club,actor));
    }
    @PutMapping("/routes/{id}")
    ResponseEntity<ClubRouteLibraryService.Route> save(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,
            @PathVariable UUID id,@RequestBody ClubRouteLibraryService.Save input) {
        return data(routes.save(club,actor,id,input));
    }
    @GetMapping("/routes/{id}/draft")
    ResponseEntity<Map<String,ObjectNode>> draft(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@PathVariable UUID id,
            @RequestParam("expected_revision") long revision) {
        return data(Map.of("draft",routes.draft(club,actor,id,revision)));
    }

    private static <T> ResponseEntity<T> data(T body) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body); }
    private static ResponseEntity<Void> empty() { return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build(); }
}
