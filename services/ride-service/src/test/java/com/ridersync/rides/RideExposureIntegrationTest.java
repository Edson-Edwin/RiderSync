package com.ridersync.rides;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.repository.RideRepository;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.kafka.core.KafkaTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"JWT_SECRET=test-only-ride-secret-at-least-32-characters", "spring.jpa.hibernate.ddl-auto=validate", "spring.kafka.listener.auto-startup=false", "spring.kafka.bootstrap-servers=127.0.0.1:1"})
@Testcontainers
@SuppressWarnings("null")
public class RideExposureIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
    }
    @MockBean KafkaTemplate<String, String> kafka;


    @Autowired
    private TestRestTemplate restTemplate;

    @Autowired
    private RideRepository rideRepository;

    @Test
    @DisplayName("Should not expose private rides on public feed")
    public void testPublicFeedHidesPrivateRides() {
        Ride privateRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode(UUID.randomUUID().toString().substring(0,8))
                .build();
        rideRepository.save(privateRide);

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides", String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).doesNotContain("Secret Ride");
        assertThat(response.getBody()).doesNotContain(privateRide.getJoinCode());
    }

    @Test
    @DisplayName("Should return 401 when anonymous user requests private ride by ID")
    public void testPrivateRideRequiresAuth() {
        Ride privateRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Secret Ride")
                .privacy("PRIVATE")
                .status("PLANNED")
                .joinCode(UUID.randomUUID().toString().substring(0,8))
                .build();
        UUID rideId = rideRepository.save(privateRide).getId();

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(response.getBody()).doesNotContain(privateRide.getJoinCode());
    }

    @Test
    @DisplayName("Should not leak joinCode on public ride details")
    public void testPublicRideHidesJoinCode() {
        Ride publicRide = Ride.builder()
                .creatorId(UUID.randomUUID())
                .title("Public Ride")
                .privacy("PUBLIC")
                .status("PLANNED")
                .joinCode("NOLEAK58")
                .build();
        UUID rideId = rideRepository.save(publicRide).getId();

        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/rides/" + rideId, String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains("Public Ride");
        assertThat(response.getBody()).doesNotContain("NOLEAK58");
    }
    @Test void adminAnalyticsRejectAnonymousAndOrdinaryRiders() {
        assertThat(restTemplate.getForEntity("/api/v1/rides/admin/analytics/growth",String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        var headers=new org.springframework.http.HttpHeaders();
        headers.setBearerAuth(io.jsonwebtoken.Jwts.builder().subject(UUID.randomUUID().toString()).claim("role","ROLE_USER").expiration(new java.util.Date(System.currentTimeMillis()+60000)).signWith(io.jsonwebtoken.security.Keys.hmacShaKeyFor("test-only-ride-secret-at-least-32-characters".getBytes(java.nio.charset.StandardCharsets.UTF_8))).compact());
        assertThat(restTemplate.exchange("/api/v1/rides/admin/analytics/growth",org.springframework.http.HttpMethod.GET,new org.springframework.http.HttpEntity<>(headers),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

}
