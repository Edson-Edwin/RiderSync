package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubService;
import com.ridersync.rides.service.ClubService.Detail;
import com.ridersync.rides.service.ClubService.Directory;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/clubs")
public class ClubController {
    private final ClubService clubs;
    public ClubController(ClubService clubs) {this.clubs=clubs;}
    public record Create(String name,UUID requestId) {}
    public record Invite(String email) {}
    public record Preferences(String frequency) {}

    @GetMapping
    public ResponseEntity<Directory> directory(@AuthenticationPrincipal UUID user,@RequestParam(defaultValue="") String q,@RequestParam(defaultValue="0") int page) {
        return data(clubs.list(user,q,page,false));
    }
    @GetMapping("/me")
    public ResponseEntity<Directory> mine(@AuthenticationPrincipal UUID user,@RequestParam(defaultValue="0") int page){
        return data(clubs.list(user,"",page,true));
    }
    @PostMapping
    public ResponseEntity<Detail> create(@AuthenticationPrincipal UUID user,@RequestBody Create input) {
        return data(clubs.create(user,input.requestId(),input.name()));
    }
    @GetMapping("/{club}")
    public ResponseEntity<Detail> detail(@PathVariable UUID club,@AuthenticationPrincipal UUID user) {
        return data(clubs.detail(club,user));
    }
    @PostMapping("/{club}/membership/{action}")
    public ResponseEntity<Detail> membership(@PathVariable UUID club,@AuthenticationPrincipal UUID user,@PathVariable String action) {
        return data(clubs.membership(club,user,action));
    }
    @PostMapping("/{club}/invites")
    public ResponseEntity<Detail> invite(@PathVariable UUID club,@AuthenticationPrincipal UUID user,@RequestBody Invite input) {
        return data(clubs.invite(club,user,input.email()));
    }
    @PostMapping("/{club}/members/{target}/{action}")
    public ResponseEntity<Detail> moderate(@PathVariable UUID club,@AuthenticationPrincipal UUID user,@PathVariable UUID target,@PathVariable String action) {
        return data(clubs.moderate(club,user,target,action));
    }
    @PutMapping("/{club}/preferences")
    public ResponseEntity<Detail> preferences(@PathVariable UUID club,@AuthenticationPrincipal UUID user,@RequestBody Preferences input) {
        return data(clubs.preferences(club,user,input.frequency()));
    }
    private static <T> ResponseEntity<T> data(T value) {return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);}
}
