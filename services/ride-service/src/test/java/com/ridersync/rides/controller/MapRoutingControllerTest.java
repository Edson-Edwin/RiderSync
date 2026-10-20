package com.ridersync.rides.controller;

import com.ridersync.rides.service.MapRoutingService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class MapRoutingControllerTest {
    @Test void sendsSafeRoutingExplanationToTheBrowserWithTheFailureStatus() throws Exception {
        var maps=mock(MapRoutingService.class);
        when(maps.calculate(any())).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "The map provider's request limit has been reached. Please retry later."));
        var mvc=MockMvcBuilders.standaloneSetup(new MapRoutingController(maps)).build();
        mvc.perform(post("/api/v1/routing/calculate-route").contentType(MediaType.APPLICATION_JSON)
                .content("{\"waypoints\":[{\"latitude\":9,\"longitude\":76},{\"latitude\":10,\"longitude\":77}],\"vehicle_profile\":\"motorcycle\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("The map provider's request limit has been reached. Please retry later."));
    }
    @Test void preservesInvalidStopValidationAsBadRequest() throws Exception {
        var mvc=MockMvcBuilders.standaloneSetup(new MapRoutingController(
                new MapRoutingService("openrouteservice","https://routes.example","private-key","http://unused","https://places.example","photon"))).build();
        mvc.perform(post("/api/v1/routing/calculate-route").contentType(MediaType.APPLICATION_JSON)
                .content("{\"waypoints\":[{\"latitude\":91,\"longitude\":76},{\"latitude\":10,\"longitude\":77}]}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").value("Invalid coordinates"));
    }
}
