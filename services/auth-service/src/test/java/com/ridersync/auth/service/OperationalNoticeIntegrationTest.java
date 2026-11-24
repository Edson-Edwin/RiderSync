package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.auth.controller.OperationalNoticesController;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

/** Run against a fresh native PostgreSQL test DB with auth migrations installed. */
@EnabledIfEnvironmentVariable(named="RIDERSYNC_NOTICE_TEST_JDBC_URL", matches=".+")
public class OperationalNoticeIntegrationTest {
    private final ObjectMapper json=new ObjectMapper();
    private final JdbcTemplate db=new JdbcTemplate(new DriverManagerDataSource(
        System.getenv("RIDERSYNC_NOTICE_TEST_JDBC_URL"),System.getenv("PGUSER"),System.getenv("PGPASSWORD")));
    private final OperationalNotices notices=new OperationalNotices(db);

    @Test
    public void operationalLifecycle() throws Exception {
        UUID rider=user(),other=user(),ride=UUID.randomUUID();
        var requests=new CopyOnWriteArrayList<JsonNode>();
        var responseCode=new AtomicInteger(201);
        var inflight=new AtomicReference<CountDownLatch>();
        var release=new CountDownLatch(1);
        var webhookBeforeReply=new AtomicReference<OperationalEmail>();
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/smtp", exchange->{
            try {
                JsonNode data=json.readTree(exchange.getRequestBody());
                requests.add(data);
                var signal=inflight.getAndSet(null);
                if(signal!=null) {
                    signal.countDown();
                    try { if(!release.await(5,TimeUnit.SECONDS)) throw new java.io.IOException("fixture timeout"); }
                    catch(InterruptedException interrupted) { Thread.currentThread().interrupt(); throw new java.io.IOException(interrupted); }
                }
                String tag=data.path("tags").get(0).asText();
                String messageID="<"+tag+"@fixture.invalid>";
                var worker=webhookBeforeReply.getAndSet(null);
                if(worker!=null) worker.callback(receipt("delivered",tag,messageID,Instant.now().minusSeconds(4)));
                byte[] response=json.createObjectNode().put("messageId",messageID).toString().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(responseCode.get(),response.length);
                exchange.getResponseBody().write(response);
            } finally { exchange.close(); }
        });
        server.start();
        var worker=new OperationalEmail(db,json,new org.springframework.jdbc.datasource.DataSourceTransactionManager(db.getDataSource()),"test-key","sender@example.invalid","http://127.0.0.1:"+server.getAddress().getPort()+"/smtp");
        try {
            var now=Instant.now();
            var source=UUID.randomUUID();
            record(source,rider,ride,"RIDE_INVITED",now,null);
            record(source,rider,ride,"RIDE_INVITED",now,null);
            worker.runOnce();
            assertEquals(1,notices.history(rider,0).items().size());
            assertEquals("IN_APP_ONLY",status(source));
            assertTrue(requests.isEmpty());
            assertTrue(notices.history(other,0).items().isEmpty());
            assertThrows(ResponseStatusException.class,()->notices.save(rider,new OperationalNotices.Preferences(true,"Mars/Base",30)));
            notices.save(rider,new OperationalNotices.Preferences(true,"Asia/Kolkata",30));

            var confirmation=UUID.randomUUID();
            var start=now.plusSeconds(3*3600);
            record(confirmation,rider,ride,"RIDE_CONFIRMED",now.plusMillis(1),start);
            responseCode.set(429);
            worker.runOnce();
            assertEquals("RETRYING",status(confirmation));
            String firstKey=requests.get(0).path("headers").path("idempotencyKey").asText();
            responseCode.set(201);
            forceRetry(confirmation);
            worker.runOnce();
            assertEquals("ACCEPTED",status(confirmation));
            assertEquals(firstKey,requests.get(1).path("headers").path("idempotencyKey").asText());
            assertTrue(requests.get(1).path("textContent").asText().contains("Asia/Kolkata"));
            var tag=requests.get(1).path("tags").get(0).asText();
            var messageID="<"+tag+"@fixture.invalid>";
            var bounced=receipt("hard_bounce",tag,messageID,now.minusSeconds(1));
            var delivered=receipt("delivered",tag,messageID,now.minusSeconds(3));
            var controller=new OperationalNoticesController(notices,worker,json,"test-secret");
            var request=new MockHttpServletRequest();
            request.setContent(json.writeValueAsBytes(bounced));
            assertThrows(ResponseStatusException.class,()->controller.callback("Bearer wrong",request));
            assertEquals("ACCEPTED",status(confirmation));
            controller.callback("Bearer test-secret",request);
            worker.callback(bounced);
            worker.callback(delivered);
            assertEquals("BOUNCED",status(confirmation));

            var suppressed=UUID.randomUUID();
            var beforeSuppression=requests.size();
            record(suppressed,rider,UUID.randomUUID(),"RIDE_INVITED",now,null);
            worker.runOnce();
            assertEquals(beforeSuppression,requests.size());
            assertEquals("SUPPRESSED",status(suppressed));
            db.update("UPDATE auth_schema.users SET email=? WHERE id=?",UUID.randomUUID()+"@fixture.invalid",rider);
            webhookBeforeReply.set(worker);
            var change=UUID.randomUUID();
            record(change,rider,ride,"RIDE_CHANGED",now.plusMillis(2),start);
            worker.runOnce();
            assertEquals("DELIVERED",status(change));

            var cancellation=UUID.randomUUID();
            record(cancellation,rider,ride,"RIDE_CANCELLED",now.plusSeconds(3),null);
            record(UUID.randomUUID(),rider,ride,"RIDE_CHANGED",now.plusSeconds(2),now.plusSeconds(600));
            var count=requests.size();
            notices.save(rider,new OperationalNotices.Preferences(false,"Asia/Kolkata",30));
            worker.runOnce();
            assertEquals(count,requests.size());
            assertEquals("IN_APP_ONLY",status(cancellation));
            assertFalse(notices.history(rider,0).items().stream().anyMatch(n->n.kind().endsWith("_REMINDER")));

            var otherRide=UUID.randomUUID();
            record(UUID.randomUUID(),rider,otherRide,"REMINDER_SEED",now,now.plusSeconds(599));
            worker.runOnce(); worker.runOnce();
            assertEquals(1,notices.history(rider,0).items().stream().filter(n->n.kind().equals("RIDE_REMINDER")).count());
            assertFalse(notices.history(rider,0).items().stream().anyMatch(n->n.kind().equals("REMINDER_SEED")));
            record(UUID.randomUUID(),rider,UUID.randomUUID(),"REMINDER_SEED",now,now.minusSeconds(60));
            worker.runOnce();
            assertEquals(1,notices.history(rider,0).items().stream().filter(n->n.kind().equals("RIDE_REMINDER")).count());

            notices.save(rider,new OperationalNotices.Preferences(true,"Asia/Kolkata",0));
            var ambiguous=UUID.randomUUID();
            record(ambiguous,rider,ride,"RIDE_INVITED",now.plusSeconds(4),null);
            db.update("""
                UPDATE auth_schema.operational_notices SET email_status='RETRYING',first_attempt=now()-interval '16 minutes',
                    next_attempt=now()-interval '1 second',attempts=1 WHERE source_id=?
                """,ambiguous);
            count=requests.size();
            worker.runOnce();
            assertEquals(count,requests.size());
            assertEquals("UNCERTAIN",status(ambiguous));
            var submitted=new CountDownLatch(1);
            inflight.set(submitted);
            record(UUID.randomUUID(),rider,ride,"RIDE_INVITED",now.plusSeconds(5),null);
            var dispatch=CompletableFuture.runAsync(worker::runOnce);
            assertTrue(submitted.await(3,TimeUnit.SECONDS));
            var optOut=CompletableFuture.runAsync(()->notices.save(rider,new OperationalNotices.Preferences(false,"Asia/Kolkata",0)));
            try {
                assertThrows(TimeoutException.class,()->optOut.get(150,TimeUnit.MILLISECONDS));
            } finally {release.countDown();}
            dispatch.get(5,TimeUnit.SECONDS);
            optOut.get(5,TimeUnit.SECONDS);
            count=requests.size();
            record(UUID.randomUUID(),rider,ride,"RIDE_CANCELLED",now.plusSeconds(6),null);
            worker.runOnce();
            assertEquals(count,requests.size());
            assertFalse(notices.matrix().items().isEmpty());
        } finally {
            release.countDown();
            server.stop(0);
            db.update("DELETE FROM auth_schema.users WHERE id IN (?,?)",rider,other);
        }
    }
    private JsonNode receipt(String type,String tag,String id,Instant time) {
        return json.createObjectNode().put("event",type).put("X-Mailin-custom",tag).put("message-id",id).put("ts_event",time.getEpochSecond());
    }
    private UUID user() {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,email,hashed_password,is_verified) VALUES(?,?,?,true)",id,id+"@fixture.invalid","test-only");
        return id;
    }
    private void record(UUID source,UUID rider,UUID ride,String kind,Instant occurred,Instant starts) {
        db.queryForObject("SELECT auth_schema.record_operational_notice(?,?,?,'ride',?,?,?)",Object.class,source,rider,kind,
                ride,Timestamp.from(occurred),starts==null?null:Timestamp.from(starts));
    }
    private String status(UUID id) {
        return db.queryForObject("SELECT email_status FROM auth_schema.operational_notices WHERE source_id=?",String.class,id);
    }
    private void forceRetry(UUID id) {
        db.update("UPDATE auth_schema.operational_notices SET next_attempt=now()-interval '1 second' WHERE source_id=?",id);
    }
}
