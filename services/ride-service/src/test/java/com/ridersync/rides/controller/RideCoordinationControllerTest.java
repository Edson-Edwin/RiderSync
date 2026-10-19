package com.ridersync.rides.controller;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.ridersync.rides.service.RideService;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class RideCoordinationControllerTest {
  @Test
  void membershipIsRequiredAndClientsCannotImpersonateAnotherRider() {
    var rides = mock(RideService.class);
    var db = mock(JdbcTemplate.class);
    var api = new RideCoordinationController(rides, db);
    UUID ride = UUID.randomUUID(), user = UUID.randomUUID();
    assertEquals(
        403,
        assertThrows(ResponseStatusException.class, () -> api.list(ride, user))
            .getStatusCode()
            .value());
    verifyNoInteractions(db);
    when(rides.isRideMember(ride, user)).thenReturn(true);
    assertEquals(
        400,
        assertThrows(
                ResponseStatusException.class,
                () -> api.update(ride, user, Map.of("status", "EMERGENCY_DISPATCHED")))
            .getStatusCode()
            .value());
    api.update(ride, user, Map.of("status", "NEED_FUEL", "user_id", UUID.randomUUID().toString()));
    verify(db).update(anyString(), eq(ride), eq(user), eq("NEED_FUEL"));
  }
}
