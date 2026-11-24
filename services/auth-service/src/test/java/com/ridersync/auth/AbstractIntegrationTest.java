package com.ridersync.auth;

import com.redis.testcontainers.RedisContainer;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureTestRestTemplate;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.KafkaContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@AutoConfigureTestRestTemplate
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Testcontainers
public abstract class AbstractIntegrationTest {

    // API tests inspect and reset the outbox. Do not let the scheduled worker
    // race that cleanup; delivery is covered by OutboxDeliveryTest and the
    // deployment smoke tests using the real worker.
    @org.springframework.test.context.bean.override.mockito.MockitoBean
    private com.ridersync.auth.service.OutboxEventProcessor outboxEventProcessor;

    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>(DockerImageName.parse("postgres:15-alpine"))
            .withDatabaseName("roadsync_db")
            .withUsername("roadsync")
            .withPassword("roadsync_password");

    static final RedisContainer redis = new RedisContainer(DockerImageName.parse("redis:7-alpine"));

    static final KafkaContainer kafka = new KafkaContainer(DockerImageName.parse("confluentinc/cp-kafka:7.4.0"));

    static {
        postgres.start();
        redis.start();
        kafka.start();
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        // Most auth fixtures intentionally omit other platform schemas.
        registry.add("account.deletion.required-tables", () -> "");
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl() + "?currentSchema=auth_schema");
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
        registry.add("spring.data.redis.host", redis::getHost);
        registry.add("spring.data.redis.port", () -> redis.getFirstMappedPort());
        registry.add("spring.kafka.bootstrap-servers", kafka::getBootstrapServers);
        registry.add("spring.flyway.url", postgres::getJdbcUrl);
        registry.add("spring.flyway.user", postgres::getUsername);
        registry.add("spring.flyway.password", postgres::getPassword);
        registry.add("jwt.secret", () -> "test-jwt-secret-at-least-32-characters-long-for-testing");
    }
}
