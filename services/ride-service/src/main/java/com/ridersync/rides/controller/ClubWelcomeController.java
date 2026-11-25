package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubWelcomeService;
import com.ridersync.rides.service.ClubWelcomeService.*;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}/welcome")
public class ClubWelcomeController {
    private final ClubWelcomeService service;
    public ClubWelcomeController(ClubWelcomeService service) { this.service=service; }
    private <T> ResponseEntity<T> data(T value) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value); }
    @GetMapping
    public ResponseEntity<Welcome> read(@PathVariable UUID club,@AuthenticationPrincipal UUID user) {
        return data(service.read(club,user));
    }
    @PutMapping
    public ResponseEntity<Welcome> save(@PathVariable UUID club,@AuthenticationPrincipal UUID user,@RequestBody Card card) {
        return data(service.save(club,user,card));
    }
    @PutMapping("/rides/{ride}")
    public ResponseEntity<Welcome> link(@PathVariable UUID club,@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return data(service.link(club,user,ride));
    }
    @GetMapping("/rides/{ride}/buddies")
    public ResponseEntity<Buddies> list(@PathVariable UUID club,@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return data(service.list(club,ride,user));
    }
    @PutMapping("/rides/{ride}/buddies/requests/me")
    public ResponseEntity<Buddies> request(@PathVariable UUID club,@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return data(service.request(club,ride,user));
    }
    @DeleteMapping("/rides/{ride}/buddies/requests/me")
    public ResponseEntity<Buddies> cancel(@PathVariable UUID club,@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return data(service.cancel(club,ride,user));
    }
    @PutMapping("/rides/{ride}/buddies/requests/{rider}/accept")
    public ResponseEntity<Buddies> accept(@PathVariable UUID club,@PathVariable UUID ride,@PathVariable UUID rider,@AuthenticationPrincipal UUID user) {
        return data(service.accept(club,ride,user,rider));
    }
}
