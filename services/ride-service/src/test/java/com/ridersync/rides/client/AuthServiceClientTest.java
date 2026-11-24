package com.ridersync.rides.client;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class AuthServiceClientTest {

    @Test
    void buildsAuthenticatedAccountLookupsAndEncodesTheEmail() {
        var client = new AuthServiceClient("https://accounts.example");
        ReflectionTestUtils.setField(client, "internalToken", "test-service-token");
        var restTemplate = (RestTemplate) ReflectionTestUtils.getField(client, "restTemplate");
        var server = MockRestServiceServer.bindTo(restTemplate).build();
        var rider = UUID.fromString("6b14d313-ab51-4db7-80d0-249b0bea0742");
        var leader = UUID.fromString("d84773d4-d3f1-46e8-9bf7-a80613c1aea9");
        String riderJson = "{\"id\":\"" + rider + "\"}";

        server.expect(requestTo("https://accounts.example/api/v1/internal/users/by-email?email=rider%2Bclub%40example.test"))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header("X-Service-Token", "test-service-token"))
                .andRespond(withSuccess(riderJson, MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://accounts.example/api/v1/internal/users/batch?ids=" + rider + "," + leader))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header("X-Service-Token", "test-service-token"))
                .andRespond(withSuccess("[" + riderJson + ", {\"id\":\"" + leader + "\"}]", MediaType.APPLICATION_JSON));

        assertEquals(Map.of("id", rider.toString()), client.getUserByEmail("rider+club@example.test"));
        assertEquals(List.of(Map.of("id", rider.toString()), Map.of("id", leader.toString())),
                client.getUsersBatch(List.of(rider, leader)));
        server.verify();
    }
}
