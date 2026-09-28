package com.ridersync.rental;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
public abstract class AbstractIntegrationTest {

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://localhost:5434/rental_db?currentSchema=rental_schema");
        registry.add("spring.datasource.username", () -> "roadsync");
        registry.add("spring.datasource.password", () -> "roadsync_password");
        registry.add("spring.flyway.url", () -> "jdbc:postgresql://localhost:5434/rental_db");
        registry.add("spring.flyway.user", () -> "roadsync");
        registry.add("spring.flyway.password", () -> "roadsync_password");
        registry.add("spring.kafka.bootstrap-servers", () -> "localhost:9092");
        registry.add("jwt.secret", () -> "test-jwt-secret-at-least-32-characters-long-for-testing");
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "none");
    }
}
