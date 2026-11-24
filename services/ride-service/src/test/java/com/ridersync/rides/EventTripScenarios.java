package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.client.EventTripSources;
import com.ridersync.rides.service.EventTripService;
import com.ridersync.rides.service.TripSchedule;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

public class EventTripScenarios {
    private static void status(int code, Runnable action) {
        assertEquals(code,assertThrows(ResponseStatusException.class,action::run).getStatusCode().value());
    }
    private static void reply(HttpExchange exchange,int code,byte[] data) throws IOException {
        exchange.getResponseHeaders().set("Content-Type","application/json");
        exchange.sendResponseHeaders(code,data.length);
        try(var out=exchange.getResponseBody()) {out.write(data);}
    }
    public static void verify(JdbcTemplate db,PlatformTransactionManager manager) throws Exception {
        UUID user=UUID.randomUUID(), other=UUID.randomUUID(), event=UUID.randomUUID(), booking=UUID.randomUUID(),ride=UUID.randomUUID();
        if(Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class))) {
            for(UUID id:List.of(user,other)) db.update("INSERT INTO auth_schema.users(id,email,hashed_password,is_verified) VALUES(?,?,'unused',true)",id,id+"@example.test");
        }
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,privacy,status,scheduled_at) VALUES(?,?,'Members ride','PUBLIC','PLANNED','2032-02-01T09:00:00Z')",ride,other);
        var router=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var json=new ObjectMapper();
        var eventCode=new AtomicInteger(200);var rentalCode=new AtomicInteger(200);var unexpected=new AtomicInteger();
        var eventStatus=new AtomicReference<>("PUBLISHED");var bookingStatus=new AtomicReference<>("PENDING");
        var eventStart=new AtomicReference<>("2032-02-01T15:30:00+05:30");
        var bookingOwner=new AtomicReference<>(user);var venue=new AtomicReference<>("Main gate");
        String origin="http://127.0.0.1:"+router.getAddress().getPort();
        router.createContext("/",x->{
            try(x) {
                String path=x.getRequestURI().getPath();
                if(!"GET".equals(x.getRequestMethod()) || !List.of("Bearer "+user,"Bearer "+other).contains(x.getRequestHeaders().getFirst("Authorization"))) {
                    unexpected.incrementAndGet();reply(x,403,new byte[0]);return;
                }
                if(path.equals("/api/v1/events/"+event)) {
                    if(eventCode.get()==302)x.getResponseHeaders().set("Location",origin+"/forbidden-redirect");
                    var body=Map.of("id",event,"creator_id",other,"title","Member meetup","status",eventStatus.get(),
                            "rsvp_status","GOING","start_at",eventStart.get(),"location",Map.of("location_name",venue.get()));
                    reply(x,eventCode.get(),json.writeValueAsBytes(body));return;
                }
                if(path.equals("/api/v1/rent/bookings/"+booking)) {
                    var body=Map.of("id",booking,"renterUserId",bookingOwner.get(),"status",bookingStatus.get(),"startTime","2032-02-01T14:00:00+05:30",
                            "endTime","2032-02-01T18:00:00+05:30","bikeTitle","Tourer","pickupAddress","Depot","pickupContact","secret contact","totalAmount",1234);
                    reply(x,rentalCode.get(),json.writeValueAsBytes(body));return;
                }
                unexpected.incrementAndGet();reply(x,404,new byte[0]);
            }
        });
        router.start();
        String auth="Bearer "+user;
        try {
            var sources=new EventTripSources(origin,origin,json);
            var trips=new EventTripService(db,sources,manager);
            assertFalse(trips.get(event,user,auth).saved());
            assertEquals(other,sources.event(event,auth).creatorId());
            // Public visibility or a pending ride application cannot establish rider membership.
            status(404,()->trips.save(event,user,auth,0L,ride,null));
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES(?,?,'REQUESTED')",ride,user);
            status(404,()->trips.save(event,user,auth,0L,ride,null));
            db.update("UPDATE rides_schema.ride_participants SET status='ACCEPTED' WHERE ride_id=? AND user_id=?",ride,user);
            bookingOwner.set(other); // listing-owner access to a receipt is insufficient.
            status(404,()->trips.save(event,user,auth,0L,ride,booking));
            bookingOwner.set(user);rentalCode.set(503);
            status(503,()->trips.save(event,user,auth,0L,ride,booking));
            rentalCode.set(200);eventCode.set(302);
            status(503,()->trips.save(event,user,auth,0L,ride,booking));
            eventCode.set(200);
            var saved=trips.save(event,user,auth,0L,ride,booking);
            assertEquals(1,saved.revision());assertTrue(saved.saved());
            assertEquals("2032-02-01T10:00:00Z",saved.event().get("start_at").asText());
            assertEquals("2032-02-01T08:30:00Z",saved.rental().get("start_at").asText());
            assertFalse(saved.rental().toString().contains("secret contact"));assertFalse(saved.rental().toString().contains("1234"));
            assertNull(trips.get(event,other,"Bearer "+other).rental());
            eventStart.set("2032-02-01T16:30:00+05:30"); // later meetup, still after departure and before the bike is due.
            var rescheduled=trips.get(event,user,auth);
            assertTrue(rescheduled.checks().stream().anyMatch(c->c.code().equals("EVENT_CHANGED")));
            assertTrue(rescheduled.checks().stream().noneMatch(c->c.level().equals("CONFLICT")));
            db.update("UPDATE rides_schema.rides SET start_location_name='Tea stall' WHERE id=?",ride);
            venue.set("East gate");eventStatus.set("CANCELLED");bookingStatus.set("CONFIRMED");
            var changed=trips.get(event,user,auth);
            assertTrue(changed.checks().stream().map(TripSchedule.Check::code).toList().containsAll(List.of("EVENT_CHANGED","RIDE_CHANGED","RENTAL_CHANGED")));
            assertEquals("CANCELLED",changed.event().get("status").asText());assertEquals("East gate",changed.event().get("venue").asText());
            assertEquals("PLANNED",changed.ride().get("status").asText());assertEquals("CONFIRMED",changed.rental().get("status").asText());
            eventCode.set(404);rentalCode.set(503);
            db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,user);
            assertEquals(event,trips.list(user,0).trips().get(0).eventId());
            assertTrue(trips.list(other,0).trips().isEmpty());
            var lost=trips.get(event,user,auth);
            assertEquals("INACCESSIBLE",lost.event().get("availability").asText());assertEquals(2,lost.ride().size());
            assertEquals("UNAVAILABLE",lost.rental().get("availability").asText());assertEquals(2,lost.rental().size());
            assertEquals(2,trips.save(event,user,auth,1L,null,booking).revision()); // remove inaccessible ride during provider outage
            assertTrue(lost.checks().stream().noneMatch(c->c.code().endsWith("_CHANGED")));
            eventCode.set(200);rentalCode.set(200);
            var recovered=trips.get(event,user,auth);
            assertTrue(recovered.checks().stream().map(TripSchedule.Check::code).toList().containsAll(List.of("EVENT_CHANGED","RENTAL_CHANGED")));
            assertTrue(recovered.checks().stream().noneMatch(c->c.code().equals("RIDE_CHANGED")));
            var reviewed=trips.save(event,user,auth,2L,null,booking);
            assertTrue(reviewed.checks().stream().noneMatch(c->c.code().endsWith("_CHANGED")));
            assertEquals(3,reviewed.revision());
            assertEquals(32,db.queryForObject("SELECT octet_length(rental_fingerprint) FROM rides_schema.event_trip_plans WHERE user_id=? AND event_id=?",Integer.class,user,event));
            var cleared=trips.discard(event,user,auth,3L);
            assertFalse(cleared.saved());assertEquals(4,cleared.revision());
            assertTrue(db.queryForObject("""
                    SELECT event_fingerprint IS NULL AND rental_fingerprint IS NULL AND ride_fingerprint IS NULL
                    FROM rides_schema.event_trip_plans WHERE user_id=? AND event_id=?
                    """,Boolean.class,user,event));
            assertTrue(trips.list(user,0).trips().isEmpty());
            status(409,()->trips.save(event,user,auth,1L,null,null));
            eventCode.set(200);rentalCode.set(200);
            var pool=Executors.newFixedThreadPool(2);
            try {
                var gate=new CountDownLatch(1);
                java.util.concurrent.Callable<Integer> write=()->{
                    gate.await();
                    try {return (int)trips.save(event,user,auth,4L,null,null).revision();}
                    catch(ResponseStatusException stale) {return stale.getStatusCode().value();}
                };
                var a=pool.submit(write);var b=pool.submit(write);gate.countDown();
                assertEquals(List.of(5,409),java.util.stream.Stream.of(a.get(12,TimeUnit.SECONDS),b.get(12,TimeUnit.SECONDS)).sorted().toList());
            } finally {pool.shutdownNow();}
            for(int i=0;i<10;i++) db.update("INSERT INTO rides_schema.event_trip_plans(user_id,event_id,revision,saved) VALUES(?,?,1,true)",user,UUID.randomUUID());
            assertTrue(trips.list(user,0).hasMore());assertEquals(10,trips.list(user,0).trips().size());
            assertFalse(trips.list(user,1).hasMore());assertEquals(1,trips.list(user,1).trips().size());
            status(400,()->trips.list(user,-1));
            assertEquals(0,unexpected.get(),"only authorized GETs to the two original fixed service endpoints");
            assertEquals("PLANNED",db.queryForObject("SELECT status FROM rides_schema.rides WHERE id=?",String.class,ride));
        } finally {router.stop(0);}
    }
}
