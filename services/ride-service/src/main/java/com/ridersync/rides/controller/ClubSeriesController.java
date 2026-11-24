package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.ridersync.rides.service.ClubSeriesService;
import com.ridersync.rides.service.ClubSeriesService.*;
import java.util.*;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}/series")
public class ClubSeriesController {
    private final ClubSeriesService service;
    public ClubSeriesController(ClubSeriesService service) {this.service=service;}

    @GetMapping
    ResponseEntity<List<Series>> list(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,
                                      @RequestParam(required=false) UUID before) {
        return result(service.list(club,actor,before));
    }

    @PostMapping
    ResponseEntity<Series> create(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@RequestBody Create body) {
        return result(service.create(club,actor,body));
    }

    @PatchMapping("/{series}/occurrences/{occurrence}")
    ResponseEntity<Series> edit(@PathVariable UUID club,@PathVariable UUID series,@PathVariable UUID occurrence,
                                @AuthenticationPrincipal UUID actor,@RequestBody Edit body) {
        return result(service.edit(club,series,occurrence,actor,body));
    }

    @GetMapping("/{series}/occurrences/{occurrence}/draft")
    ResponseEntity<Map<String,ObjectNode>> draft(@PathVariable UUID club,@PathVariable UUID series,
                @PathVariable UUID occurrence,@AuthenticationPrincipal UUID actor,@RequestParam("expected_revision") long revision) {
        return result(Map.of("draft",service.draft(club,series,occurrence,actor,revision)));
    }

    private static <T> ResponseEntity<T> result(T value) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
    }
}
