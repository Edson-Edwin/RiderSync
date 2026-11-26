package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.security.JwtTokenProvider;
import com.ridersync.rides.security.SecurityConfig;
import com.ridersync.rides.service.GroupLocationConsent;
import com.ridersync.rides.service.RideService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.jackson2.autoconfigure.Jackson2AutoConfiguration;
import org.springframework.boot.security.autoconfigure.web.servlet.SecurityFilterAutoConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(controllers = RideController.class)
// Register the production security chain before MockMvc's standalone servlet filters.
@ImportAutoConfiguration({Jackson2AutoConfiguration.class, SecurityFilterAutoConfiguration.class})
@Import(SecurityConfig.class)
@SuppressWarnings("null")
public class RideControllerTest {

    private static final UUID USER_ID = UUID.fromString("669fcd68-c37f-4c2a-b429-84d780b36686");
    private static final String TOKEN = "controller-test-token";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private RideService rideService;

    @MockitoBean
    private GroupLocationConsent locationConsent;

    @MockitoBean
    private JwtTokenProvider jwtTokenProvider;
    @MockitoBean private com.ridersync.rides.security.SessionAuthority authority;

    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    public void setup() {
        when(authority.current(TOKEN)).thenReturn(new com.ridersync.rides.security.SessionAuthority.Current(USER_ID,"ROLE_USER"));
        when(jwtTokenProvider.authenticate(TOKEN)).thenReturn(new JwtTokenProvider.Identity(USER_ID, "ROLE_USER"));
    }

    @Test
    void privateDepartureAndClubReadsRequireAnAccount() throws Exception {
        for (String path : List.of(
                "/api/v1/rides/" + USER_ID + "/departure-board",
                "/api/v1/rides/" + USER_ID + "/my-buddies",
                "/api/v1/rides/clubs/" + USER_ID + "/incidents",
                "/api/v1/rides/clubs/" + USER_ID + "/ledger/export")) {
            mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(path))
                    .andExpect(status().isUnauthorized());
        }
        verifyNoInteractions(rideService);
    }

    @Test
    void reportsTimeFieldForALocalTimestampWithoutAnOffset() throws Exception {
        mockMvc.perform(post("/api/v1/rides")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scheduled_at\":\"2026-11-20T00:00:00\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.field").value("scheduled_at"))
                .andExpect(jsonPath("$.message").isNotEmpty());
        verifyNoInteractions(rideService);
    }

    @Test
    @DisplayName("Should return 200 OK when creating a ride")
    public void testCreateRide() throws Exception {
        UUID rideId = UUID.randomUUID();

        RideDto.CreateRideRequest request = new RideDto.CreateRideRequest(
                "Test Ride",
                "Description",
                "PUBLIC",
                "Start Location",
                "End Location",
                "motorcycle",
                null,
                null,
                List.of(new RideDto.WaypointRequest(1, "Point A", 12.0, 77.0, false), new RideDto.WaypointRequest(2, "Point B", 12.1, 77.1, false))
        );

        RideDto.RideResponse response = RideDto.RideResponse.builder()
                .id(rideId)
                .title("Test Ride")
                .status("PLANNED")
                .build();

        when(rideService.createRide(eq(USER_ID), any(RideDto.CreateRideRequest.class))).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + TOKEN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(rideId.toString()))
                .andExpect(jsonPath("$.title").value("Test Ride"));
    }

    @Test
    @DisplayName("Should return 200 OK when joining a ride by code")
    public void testJoinRideByCode() throws Exception {
        UUID rideId = UUID.randomUUID();
        String joinCode = "XYZ123";

        RideDto.ParticipantResponse response = RideDto.ParticipantResponse.builder()
                .id(UUID.randomUUID())
                .rideId(rideId)
                .role("RIDER")
                .status("ACCEPTED")
                .build();

        when(rideService.joinRideByCode(joinCode, USER_ID)).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides/join-by-code/{code}", joinCode)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + TOKEN)
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("RIDER"))
                .andExpect(jsonPath("$.status").value("ACCEPTED"));
    }

    @Test
    @DisplayName("Should return 200 OK when starting an active ride")
    public void testStartRide() throws Exception {
        UUID rideId = UUID.randomUUID();

        RideDto.RideResponse response = RideDto.RideResponse.builder()
                .id(rideId)
                .status("ACTIVE")
                .build();

        when(rideService.startRide(rideId, USER_ID)).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides/{id}/start", rideId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + TOKEN)
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"));
    }

    @Test
    void rejectsStartingARideWithoutAuthentication() throws Exception {
        mockMvc.perform(post("/api/v1/rides/{id}/start", UUID.randomUUID()))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(rideService);
    }
}
