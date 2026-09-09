package com.ridersync.auth.controller;

import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.service.UserService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/internal/users")
public class InternalUserController {

    private final UserService userService;

    public InternalUserController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping("/by-email")
    public ResponseEntity<AuthDto.UserResponse> getUserByEmail(@RequestParam String email) {
        return ResponseEntity.ok(userService.getUserByEmail(email));
    }

    @GetMapping("/batch")
    public ResponseEntity<List<AuthDto.UserResponse>> getUsersBatch(@RequestParam List<UUID> ids) {
        return ResponseEntity.ok(userService.getUsersBatch(ids));
    }
}
