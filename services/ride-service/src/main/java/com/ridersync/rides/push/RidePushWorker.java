package com.ridersync.rides.push;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class RidePushWorker {
    private static final Logger LOG = LoggerFactory.getLogger(RidePushWorker.class);
    private final JdbcTemplate db;
    private final FirebaseRideSender sender;
    private final String project;
    private ScheduledExecutorService executor;

    public RidePushWorker(JdbcTemplate db, FirebaseRideSender sender, Environment env) {
        this.db = db;
        this.sender = sender;
        this.project = env.getProperty("RIDE_PUSH_PROJECT_ID", "");
    }

    @PostConstruct
    void start() {
        if (project.isBlank()) return;
        executor = Executors.newSingleThreadScheduledExecutor(task -> {
            var thread = new Thread(task, "ride-update-push");
            thread.setDaemon(true);
            return thread;
        });
        executor.scheduleWithFixedDelay(() -> {
            try { drain(); }
            catch (RuntimeException failure) { LOG.warn("Ride push queue unavailable; will retry"); }
        }, 5, 5, TimeUnit.SECONDS);
        executor.scheduleWithFixedDelay(() -> {
            try { db.update("DELETE FROM rides_schema.ride_update_push_queue WHERE created_at < now()-interval '24 hours'"); }
            catch (RuntimeException failure) { LOG.warn("Ride push queue cleanup deferred"); }
        }, 1, 60, TimeUnit.MINUTES);
    }

    @PreDestroy
    void close() { if (executor != null) executor.shutdownNow(); }

    record Job(UUID id, UUID installation) {}

    void drain() {
        UUID lease = UUID.randomUUID();
        // Claim only identifiers. Account, consent, token and acknowledgment
        // are read again immediately before each external call.
        var jobs = db.query("""
            WITH batch AS (
                SELECT event_id,installation_id FROM rides_schema.ride_push_deliveries
                WHERE due_at<=now() ORDER BY due_at,event_id
                LIMIT 4 FOR UPDATE SKIP LOCKED
            )
            UPDATE rides_schema.ride_push_deliveries d SET lease_id=?,due_at=now()+interval '2 minutes'
            FROM batch b WHERE (d.event_id,d.installation_id)=(b.event_id,b.installation_id)
            RETURNING d.event_id,d.installation_id
            """, (rs, i) -> new Job(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)), lease);
        for (Job job : jobs) {
            if (Thread.currentThread().isInterrupted()) return;
            sendIfCurrent(job, lease);
        }
    }

    record Destination(String token, UUID ride, long version) {}

    private void sendIfCurrent(Job job, UUID lease) {
        var targets = db.query("""
            SELECT device.token,q.ride_id,q.version FROM rides_schema.ride_push_deliveries d
            JOIN rides_schema.ride_update_push_queue q ON q.id=d.event_id
            JOIN rides_schema.ride_push_devices device ON device.installation_id=d.installation_id AND device.user_id=q.user_id
            JOIN rides_schema.ride_plan_receipts r ON (r.ride_id,r.version,r.user_id)=(q.ride_id,q.version,q.user_id)
            JOIN rides_schema.ride_participants p ON p.ride_id=q.ride_id AND p.user_id=q.user_id
            WHERE d.event_id=? AND d.installation_id=? AND d.lease_id=? AND r.acknowledged_at IS NULL
              AND p.status='ACCEPTED' AND q.created_at > now()-interval '24 hours'
              AND NOT EXISTS (SELECT 1 FROM rides_schema.ride_plan_updates u WHERE u.ride_id=q.ride_id AND u.version>q.version)
            """, (rs, i) -> new Destination(rs.getString(1), rs.getObject(2, UUID.class), rs.getLong(3)),
                job.id(), job.installation(), lease);
        if (targets.isEmpty()) { finish(job, lease); return; }
        var target = targets.get(0);
        try {
            var result = sender.send(project, target.token(), target.ride(), target.version());
            if (result == FirebaseRideSender.Result.UNREGISTERED) {
                db.update("DELETE FROM rides_schema.ride_push_devices WHERE installation_id=? AND token=?", job.installation(), target.token());
            }
            if (result != FirebaseRideSender.Result.RETRY) { finish(job, lease); return; }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return;
        } catch (java.io.IOException failure) {
            // Provider failures may contain credentials or registration tokens.
        }
        db.update("""
            UPDATE rides_schema.ride_push_deliveries SET lease_id=NULL,attempts=attempts+1,
                due_at=now()+make_interval(secs=>LEAST(3600,60*(1<<LEAST(attempts,6))))
            WHERE event_id=? AND installation_id=? AND lease_id=?
            """, job.id(), job.installation(), lease);
        LOG.warn("Ride update push deferred for retry");
    }

    private void finish(Job job, UUID lease) {
        db.update("DELETE FROM rides_schema.ride_push_deliveries WHERE event_id=? AND installation_id=? AND lease_id=?",
                job.id(), job.installation(), lease);
    }
}
