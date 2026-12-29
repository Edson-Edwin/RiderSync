package com.ridersync.rental;

import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Testcontainers
public abstract class AbstractIntegrationTest {
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    private com.ridersync.rental.security.SessionAuthority authority;
    @org.springframework.beans.factory.annotation.Autowired
    protected com.ridersync.rental.security.FixtureSessionTokens tokenProvider;

    @org.junit.jupiter.api.BeforeEach void activeFixtureSessions() {
        org.mockito.Mockito.when(authority.current(org.mockito.ArgumentMatchers.anyString())).thenAnswer(call->{
            var identity=tokenProvider.authenticate(call.getArgument(0));
            return identity==null?null:new com.ridersync.rental.security.SessionAuthority.Current(identity.userId(),identity.role());
        });
    }


    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>(DockerImageName.parse("postgis/postgis:15-3.3").asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("rental_db")
            .withUsername("roadsync")
            .withPassword("roadsync_password")
            .withInitScript("rental-test-init.sql");

    static {
        postgres.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl() + "?currentSchema=rental_schema,public");
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
        registry.add("spring.flyway.url", postgres::getJdbcUrl);
        registry.add("spring.flyway.user", postgres::getUsername);
        registry.add("spring.flyway.password", postgres::getPassword);
        registry.add("spring.flyway.schemas", () -> "rental_schema");
        registry.add("spring.flyway.default-schema", () -> "rental_schema");
        registry.add("spring.kafka.bootstrap-servers", () -> "localhost:9092"); // Mock or disable kafka for simple tests
        registry.add("jwt.secret", () -> "test-jwt-secret-at-least-32-characters-long-for-testing");
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "none");
    }
}
