package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubPollService;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}/polls")
public class ClubPollController {
    private final ClubPollService service;

    public ClubPollController(ClubPollService service) { this.service = service; }

    @GetMapping
    ResponseEntity<ClubPollService.Page> list(@PathVariable UUID club, @AuthenticationPrincipal UUID actor,
                                              @RequestParam(required = false) UUID before) {
        return result(service.list(club, actor, before));
    }

    @GetMapping("/{poll}")
    ResponseEntity<ClubPollService.Detail> get(@PathVariable UUID club, @PathVariable UUID poll,
                                               @AuthenticationPrincipal UUID actor) {
        return result(service.get(club, poll, actor));
    }

    @PostMapping
    ResponseEntity<ClubPollService.Detail> create(@PathVariable UUID club, @AuthenticationPrincipal UUID actor,
                                                  @RequestBody ClubPollService.Create input) {
        return result(service.create(club, actor, input));
    }

    @PutMapping("/{poll}/response")
    ResponseEntity<ClubPollService.Detail> respond(@PathVariable UUID club, @PathVariable UUID poll,
                                                   @AuthenticationPrincipal UUID actor, @RequestBody ClubPollService.Ballot input) {
        return result(service.respond(club, poll, actor, input));
    }

    @PutMapping("/{poll}/confirmation")
    ResponseEntity<ClubPollService.Detail> confirm(@PathVariable UUID club, @PathVariable UUID poll,
                                                   @AuthenticationPrincipal UUID actor, @RequestBody ClubPollService.Confirm input) {
        return result(service.confirm(club, poll, actor, input));
    }

    private static <T> ResponseEntity<T> result(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
