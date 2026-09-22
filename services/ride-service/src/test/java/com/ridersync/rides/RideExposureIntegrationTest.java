package com.ridersync.rides;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.repository.RideRepository;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Disabled("Docker environment not available in test agent")
@SuppressWarnings("null")
public class RideExposureIntegrationTest {

    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private RideRepository rideRepository;

    @Test
    @DisplayName("Should not expose private rides on public feed")
    public void testPublicFeedHidesPrivateRides() {
        Ride privateRide = Ride.builder()
                .id(UUID.randomUUID())
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode("SECRET58")
                .build();
        rideRepository.save(privateRide);

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides", String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).doesNotContain("Secret Ride");
        assertThat(response.getBody()).doesNotContain("SECRET58");
    }

    @Test
    @DisplayName("Should return 401 when anonymous user requests private ride by ID")
    public void testPrivateRideRequiresAuth() {
        UUID rideId = UUID.randomUUID();
        Ride privateRide = Ride.builder()
                .id(rideId)
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode("SECRET58")
                .build();
        rideRepository.save(privateRide);

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(response.getBody()).doesNotContain("SECRET58");
    }

    @Test
    @DisplayName("Should not leak joinCode on public ride details")
    public void testPublicRideHidesJoinCode() {
        UUID rideId = UUID.randomUUID();
        Ride publicRide = Ride.builder()
                .id(rideId)
                .creatorId(UUID.randomUUID())
                .title("Public Ride")
                .privacy("PUBLIC")
                .status("PLANNED")
                .joinCode("SHOULD_NOT_LEAK")
                .build();
        rideRepository.save(publicRide);

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("Public Ride");
        assertThat(response.getBody()).doesNotContain("SHOULD_NOT_LEAK");
    }
}
