package com.ridersync.rides;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.JspritOptimizerService;
import com.ridersync.rides.service.RideService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.transaction.TestTransaction;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.lang.management.ManagementFactory;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Opt in with RIDE_LIST_BENCHMARK=1. Only aggregate counters leave this disposable database. */
@EnabledIfEnvironmentVariable(named = "RIDE_LIST_BENCHMARK", matches = "1")
@DataJpaTest(showSql = false, properties = {
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.jpa.properties.hibernate.generate_statistics=true",
        "logging.level.org.hibernate.engine.internal.StatisticalLoggingSessionEventListener=OFF"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(RideService.class)
@Testcontainers
class RideListBenchmarkTest {
    @Container static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", postgres::getJdbcUrl);
        registry.add("spring.datasource.username", postgres::getUsername);
        registry.add("spring.datasource.password", postgres::getPassword);
    }
    @Autowired RideRepository rides;
    @Autowired RideParticipantRepository participants;
    @Autowired RideService service;
    @Autowired EntityManager entityManager;
    @MockBean GraphHopperClient graphHopper;
    @MockBean RideEventPublisher publisher;
    @MockBean JspritOptimizerService optimizer;
    @MockBean AuthServiceClient auth;

    @Test
    void benchmarkRidePages() {
        UUID creator = UUID.randomUUID(), reader = UUID.randomUUID();
        for (int i = 0; i < 100; i++) {
            var ride = Ride.builder().creatorId(creator).title("ride " + i)
                    .privacy("PUBLIC").status("PLANNED").build();
            for (int j = 0; j < 3; j++) {
                ride.getWaypoints().add(Waypoint.builder().ride(ride).sequenceOrder(j)
                        .locationName("stop " + j).latitude(9.0).longitude(76.0).build());
            }
            rides.save(ride);
            participants.save(RideParticipant.builder()
                    .rideId(ride.getId()).userId(reader).role("RIDER").status("ACCEPTED").build());
        }
        // Let the service open its own read-only, repeatable-read transaction on each call.
        TestTransaction.flagForCommit();
        TestTransaction.end();
        benchmarkPages(20, null);
        benchmarkPages(24, reader);
    }

    private void benchmarkPages(int size, UUID reader) {
        var stats = entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        var thread = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        int samples = 200;
        long[] elapsed = new long[samples];
        long allocated = 0, cpu = 0;
        for (int i = -60; i < samples; i++) {
            if (i == 0) stats.clear();
            long startCpu = thread.getCurrentThreadCpuTime();
            long startBytes = thread.getCurrentThreadAllocatedBytes();
            long start = System.nanoTime();
            var page = service.getRidePage(null, reader != null, reader, Math.floorMod(i, 4), size, "", "all");
            if (i >= 0) {
                elapsed[i] = System.nanoTime() - start;
                allocated += thread.getCurrentThreadAllocatedBytes() - startBytes;
                cpu += thread.getCurrentThreadCpuTime() - startCpu;
            }
            assertEquals(size, ((List<?>) page.get("data")).size());
            assertEquals(reader == null ? 0 : size, ((List<?>) page.get("joined_ids")).size());
        }
        Arrays.sort(elapsed);
        System.out.printf(Locale.ROOT,
                "RIDE_LIST rows=%d samples=%d p50_ms=%.3f p95_ms=%.3f cpu_ms=%.3f alloc_B=%d sql=%d entities=%d%n",
                size, samples, elapsed[samples / 2 - 1] / 1e6, elapsed[samples * 95 / 100 - 1] / 1e6,
                cpu / 1e6 / samples, allocated / samples, stats.getPrepareStatementCount() / samples,
                stats.getEntityLoadCount() / samples);
    }
}
