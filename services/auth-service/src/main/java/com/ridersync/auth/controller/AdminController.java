package com.ridersync.auth.controller;

import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.service.UserService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/admin/users")
public class AdminController {

    private final UserService userService;
    public AdminController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping
    public ResponseEntity<List<AuthDto.UserResponse>> getAllUsers(@RequestParam(defaultValue="0") int page, @RequestParam(defaultValue="50") int size,@RequestParam(required=false) UUID after) {
        return ResponseEntity.ok(userService.getAllUsers(page,size,after));
    }

    @PostMapping
    public ResponseEntity<AuthDto.UserResponse> createUser(@Valid @RequestBody AuthDto.AdminCreateUserRequest request) {
        return ResponseEntity.ok(userService.adminCreateUser(request));
    }

    @PutMapping("/{id}")
    public ResponseEntity<AuthDto.UserResponse> updateUser(
            @PathVariable UUID id,
            @Valid @RequestBody AuthDto.AdminUpdateUserRequest request) {
        return ResponseEntity.ok(userService.adminUpdateUser(id, request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteUser(@PathVariable UUID id,
            @org.springframework.security.core.annotation.AuthenticationPrincipal com.ridersync.auth.domain.User administrator) {
        userService.adminDeleteUser(id, administrator.getId());
        return ResponseEntity.noContent().build();
    }

}
