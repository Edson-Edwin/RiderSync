package com.ridersync.rides.client;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.*;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.anything;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class AccountDirectoryAvailabilityTest {
    @Test void directoryAbsenceFailureAndOptionalDisplayRemainDistinct() {
        var client=new AuthServiceClient("http://directory.invalid");
        var server=MockRestServiceServer.bindTo((RestTemplate)ReflectionTestUtils.getField(client,"restTemplate")).build();
        server.expect(anything()).andRespond(withServerError());
        server.expect(anything()).andRespond(withSuccess("[]",MediaType.APPLICATION_JSON));
        server.expect(anything()).andRespond(withStatus(HttpStatus.NOT_FOUND));
        server.expect(anything()).andRespond(withServerError());
        var ids=List.of(UUID.randomUUID());
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE,assertThrows(ResponseStatusException.class,()->client.getUsersBatch(ids)).getStatusCode());
        assertTrue(client.getUsersBatch(ids).isEmpty());
        assertNull(client.getUserByEmail("rider@example.invalid"));
        assertTrue(client.displayProfiles(ids).isEmpty());
        server.verify();
    }
}
