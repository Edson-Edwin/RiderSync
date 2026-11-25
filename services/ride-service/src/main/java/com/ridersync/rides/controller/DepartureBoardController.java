package com.ridersync.rides.controller;

import com.ridersync.rides.service.DepartureBoardService;
import com.ridersync.rides.service.DepartureBoardService.Board;
import com.ridersync.rides.service.DepartureBoardService.TaskInput;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{ride}/departure-board")
public class DepartureBoardController {
    private final DepartureBoardService service;
    public DepartureBoardController(DepartureBoardService service) { this.service=service; }
    public record Resolution(Boolean resolved) {}
    public record Assignee(UUID assigneeId) {}
    private ResponseEntity<Board> data(Board board) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(board); }
    @GetMapping
    public ResponseEntity<Board> read(@PathVariable UUID ride,@AuthenticationPrincipal UUID user) {
        return data(service.read(ride,user));
    }
    @PutMapping("/follow-ups/{task}")
    public ResponseEntity<Board> assign(@PathVariable UUID ride,@PathVariable UUID task,@AuthenticationPrincipal UUID user,@RequestBody TaskInput input) {
        return data(service.assign(ride,user,task,input));
    }
    @PutMapping("/follow-ups/{task}/assignee")
    public ResponseEntity<Board> reassign(@PathVariable UUID ride,@PathVariable UUID task,@AuthenticationPrincipal UUID user,@RequestBody Assignee input) {
        return data(service.reassign(ride,user,task,input.assigneeId()));
    }
    @PutMapping("/follow-ups/{task}/resolution")
    public ResponseEntity<Board> resolve(@PathVariable UUID ride,@PathVariable UUID task,@AuthenticationPrincipal UUID user,@RequestBody Resolution input) {
        return data(service.resolve(ride,user,task,input.resolved()));
    }
}
