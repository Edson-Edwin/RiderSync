package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.dto.AuthDto;
import com.ridersync.auth.service.UserService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/users")
public class UserController {

    private final UserService userService;

    public UserController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping("/me")
    public ResponseEntity<AuthDto.UserResponse> getProfile(@AuthenticationPrincipal User user) {
        return ResponseEntity.ok(userService.getUserProfile(user.getId()));
    }

    @PatchMapping("/me")
    public ResponseEntity<AuthDto.UserResponse> updateProfile(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody AuthDto.UpdateUserRequest request) {
        return ResponseEntity.ok(userService.updateUserProfile(user.getId(), request));
    }

    @PostMapping("/me/change-password")
    public ResponseEntity<Map<String, String>> changePassword(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody AuthDto.ChangePasswordRequest request) {
        userService.changePassword(user.getId(), request);
        return ResponseEntity.ok(Map.of("message", "Password changed successfully"));
    }

    @GetMapping("/me/motorcycles")
    public ResponseEntity<List<AuthDto.MotorcycleResponse>> getMotorcycles(@AuthenticationPrincipal User user) {
        return ResponseEntity.ok(userService.getUserMotorcycles(user.getId()));
    }

    @PostMapping("/me/motorcycles")
    public ResponseEntity<AuthDto.MotorcycleResponse> addMotorcycle(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody AuthDto.MotorcycleRequest request) {
        return ResponseEntity.ok(userService.addMotorcycle(user.getId(), request));
    }

    @PutMapping("/me/motorcycles/{id}")
    public ResponseEntity<AuthDto.MotorcycleResponse> updateMotorcycle(
            @AuthenticationPrincipal User user,
            @PathVariable UUID id,
            @Valid @RequestBody AuthDto.MotorcycleRequest request) {
        return ResponseEntity.ok(userService.updateMotorcycle(user.getId(), id, request));
    }

    @DeleteMapping("/me/motorcycles/{id}")
    public ResponseEntity<Void> deleteMotorcycle(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        userService.deleteMotorcycle(user.getId(), id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/me/emergency-contacts")
    public ResponseEntity<List<AuthDto.EmergencyContactResponse>> getEmergencyContacts(@AuthenticationPrincipal User user) {
        return ResponseEntity.ok(userService.getUserEmergencyContacts(user.getId()));
    }

    @PostMapping("/me/emergency-contacts")
    public ResponseEntity<AuthDto.EmergencyContactResponse> addEmergencyContact(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody AuthDto.EmergencyContactRequest request) {
        return ResponseEntity.ok(userService.addEmergencyContact(user.getId(), request));
    }

    @PutMapping("/me/emergency-contacts/{id}")
    public ResponseEntity<AuthDto.EmergencyContactResponse> updateEmergencyContact(
            @AuthenticationPrincipal User user,
            @PathVariable UUID id,
            @Valid @RequestBody AuthDto.EmergencyContactRequest request) {
        return ResponseEntity.ok(userService.updateEmergencyContact(user.getId(), id, request));
    }

    @DeleteMapping("/me/emergency-contacts/{id}")
    public ResponseEntity<Void> deleteEmergencyContact(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        userService.deleteEmergencyContact(user.getId(), id);
        return ResponseEntity.noContent().build();
    }
}
