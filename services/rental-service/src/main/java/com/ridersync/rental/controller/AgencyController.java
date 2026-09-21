package com.ridersync.rental.controller;

import com.ridersync.rental.dto.AgencyDto;
import com.ridersync.rental.service.AgencyService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent/agencies")
public class AgencyController {
    private final AgencyService agencyService;

    public AgencyController(AgencyService agencyService) {
        this.agencyService = agencyService;
    }

    @PostMapping
    public ResponseEntity<AgencyDto> createAgency(@RequestBody AgencyDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(agencyService.createAgency(request, userId));
    }
}
