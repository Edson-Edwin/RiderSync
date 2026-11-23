package com.ridersync.rides.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.service.RideService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import com.ridersync.rides.security.JwtTokenProvider;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(controllers = RideController.class)
@AutoConfigureMockMvc(addFilters = false) // Disable security filters for unit test
@SuppressWarnings("null")
public class RideControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private RideService rideService;

    @MockBean
    private com.ridersync.rides.service.GroupLocationConsent locationConsent;

    @MockBean
    private JwtTokenProvider jwtTokenProvider;

    @Autowired
    private ObjectMapper objectMapper;

    @BeforeEach
    public void setup() {
        UUID mockUserId = UUID.randomUUID();
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(mockUserId, null, List.of())
        );
    }

    @Test
    void reportsTimeFieldForALocalTimestampWithoutAnOffset() throws Exception {
        mockMvc.perform(post("/api/v1/rides").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"scheduled_at\":\"2026-11-20T00:00:00\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.field").value("scheduled_at"))
                .andExpect(jsonPath("$.message").isNotEmpty());
        org.mockito.Mockito.verifyNoInteractions(rideService);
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

        when(rideService.createRide(any(), any(RideDto.CreateRideRequest.class))).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides")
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

        when(rideService.joinRideByCode(eq(joinCode), any())).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides/join-by-code/{code}", joinCode)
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

        when(rideService.startRide(eq(rideId), any())).thenReturn(response);

        mockMvc.perform(post("/api/v1/rides/{id}/start", rideId)
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ACTIVE"));
    }
}
