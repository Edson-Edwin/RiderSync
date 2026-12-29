package com.ridersync.rides.client;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class MapProfileClientTest {
    @Test void inviteLookupDistinguishesAnUnknownRiderFromADirectoryOutage() {
        var client = new AuthServiceClient("http://profiles.test");
        var transport = (RestTemplate) ReflectionTestUtils.getField(client, "restTemplate");
        var upstream = MockRestServiceServer.bindTo(transport).build();
        String email = "guest+test@example.test";
        String url = "http://profiles.test/api/v1/internal/users/by-email?email=guest%2Btest%40example.test";
        upstream.expect(requestTo(url)).andRespond(withStatus(HttpStatus.NOT_FOUND));
        upstream.expect(requestTo(url)).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
        var id = UUID.randomUUID();
        upstream.expect(requestTo(url)).andRespond(withSuccess("{\"id\":\"" + id + "\"}", MediaType.APPLICATION_JSON));

        assertThat(client.getUserByEmail(email)).isNull();
        assertThatThrownBy(() -> client.getUserByEmail(email))
                .isInstanceOfSatisfying(ResponseStatusException.class, failure -> {
                    assertThat(failure.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(failure.getMessage()).doesNotContain(email, "guest");
                    assertThat(failure.getCause()).isNull();
                });
        assertThat(client.getUserByEmail(email)).containsEntry("id", id.toString());
        upstream.verify();
    }

    @Test void failedBatchIsRetryableAndTheLegacyReaderKeepsItsFallback() {
        var client = new AuthServiceClient("http://profiles.test");
        var transport = (RestTemplate) ReflectionTestUtils.getField(client, "restTemplate");
        var upstream = MockRestServiceServer.bindTo(transport).build();
        var user = UUID.randomUUID();
        String url = "http://profiles.test/api/v1/internal/users/batch?ids=" + user;
        upstream.expect(requestTo(url)).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
        upstream.expect(requestTo(url)).andRespond(withSuccess(
                "[{\"id\":\"" + user + "\",\"full_name\":\"Fixture rider\"}]", MediaType.APPLICATION_JSON));
        upstream.expect(requestTo(url)).andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));
        assertThatThrownBy(() -> client.getUsersBatchForMap(List.of(user)))
                .isInstanceOfSatisfying(ResponseStatusException.class, failure -> {
                    assertThat(failure.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(failure.getMessage()).doesNotContain(user.toString());
                });
        assertThat(client.getUsersBatchForMap(List.of(user)).getFirst()).containsEntry("full_name", "Fixture rider");
        assertThat(client.getUsersBatch(List.of(user))).isEmpty();
        upstream.verify();
    }
}
