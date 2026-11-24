package com.ridersync.rental;

import com.ridersync.rental.service.FleetAvailabilityService;
import com.ridersync.rental.service.BookingFieldException;
import com.ridersync.rental.service.ListingFieldException;
import com.ridersync.rental.service.PickupScheduleService;
import com.ridersync.rental.service.PickupScheduleService.Schedule;
import com.ridersync.rental.service.PickupScheduleService.Update;
import com.ridersync.rental.service.PickupScheduleService.Window;
import com.ridersync.rental.service.FleetAvailabilityService.BlockInput;
import com.ridersync.rental.service.FleetAvailabilityService.ScheduleConflict;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class FleetAvailabilityPostgresTest {
    private final Instant start = Instant.parse("2035-02-03T03:00:00Z");
    private final Instant end = start.plusSeconds(3600);
    private final UUID owner = UUID.randomUUID(), otherOwner = UUID.randomUUID(), garageBike = UUID.randomUUID();
    private final UUID bike = UUID.randomUUID(), alias = UUID.randomUUID(), otherBike = UUID.randomUUID(), otherAgencyBike = UUID.randomUUID();
    private final UUID agency = UUID.randomUUID();
    private JdbcTemplate db;
    private TransactionTemplate tx;
    private FleetAvailabilityService fleet;

    @Test
    void enforcesPhysicalInventoryPrivacyConcurrencyAndAudit() throws Exception {
        String url = System.getenv("FLEET_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated empty PostgreSQL test database.");
        var ds = new DriverManagerDataSource(url, System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        db = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        fleet = new FleetAvailabilityService(db, Clock.fixed(start.minusSeconds(86400), ZoneOffset.UTC));
        db.execute("CREATE EXTENSION IF NOT EXISTS btree_gist");
        db.execute("CREATE SCHEMA rental_schema");
        try {
            db.execute("""
                    CREATE TABLE rental_schema.agencies(id uuid PRIMARY KEY,deleted_at timestamptz);
                    CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL,motorcycle_id uuid,
                        agency_id uuid REFERENCES rental_schema.agencies(id),bike_title text,make text,model text,status text);
                    CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid REFERENCES rental_schema.rental_listings(id),
                        rental_period tstzrange NOT NULL,status text NOT NULL,
                        EXCLUDE USING gist(listing_id WITH =,rental_period WITH &&) WHERE (status IN ('PENDING','CONFIRMED','ACTIVE')));
                    """);
            for (String migration : List.of("V17__fleet_availability.sql", "V21__fleet_pickup_schedules.sql")) {
                try (var sql=getClass().getResourceAsStream("/db/migration/"+migration)) {
                    assertNotNull(sql);
                    db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
                }
            }
            db.update("INSERT INTO rental_schema.agencies VALUES(?,NULL)",agency);
            listing(bike,owner,garageBike);listing(alias,owner,garageBike);
            listing(otherBike,owner,UUID.randomUUID());listing(otherAgencyBike,otherOwner,garageBike);
            verifyPickupSchedules();
            UUID block=UUID.randomUUID();
            save(bike,block,"MAINTENANCE","Private workshop",start,end,0);
            save(alias,block,"MAINTENANCE","Private workshop",start,end,0);
            assertEquals(1,fleet.history(owner,alias,0).items().size(),"retry must not add history");
            assertFalse(fleet.available(alias,start,end));
            assertTrue(fleet.available(otherBike,start,end));
            assertEquals("STALE_REVISION",assertThrows(ScheduleConflict.class,
                    ()->save(otherBike,block,"OTHER","Existing block ID",start,end,0)).code);
            assertTrue(fleet.available(otherAgencyBike,start,end));
            assertThrows(ResponseStatusException.class,()->fleet.list(otherOwner,bike,0));
            assertThrows(ResponseStatusException.class,()->fleet.history(otherOwner,bike,0));
            assertThrows(DataIntegrityViolationException.class,()->book(alias,start,end,"PENDING"));
            assertTrue(fleet.available(alias,end,end.plusSeconds(1)));
            UUID confirmed=book(alias,end,end.plusSeconds(3600),"CONFIRMED");
            ScheduleConflict overlap = assertThrows(ScheduleConflict.class,()->save(alias,block,"MAINTENANCE","Longer",start,end.plusSeconds(5),1));
            assertEquals("OVERLAP",overlap.code);assertEquals(confirmed,overlap.conflicts.get(0).id());
            assertEquals("CONFIRMED",overlap.conflicts.get(0).status());
            assertEquals(1,fleet.list(owner,bike,0).items().get(0).revision(),"failed edit cannot replace the existing block");
            assertEquals(1,fleet.calendar(owner,start,end,0).items().size(),"aliases cannot duplicate the calendar row");
            save(alias,block,"EXTERNAL_RESERVATION","Walk-in",start,end,1);
            assertEquals("STALE_REVISION",assertThrows(ScheduleConflict.class,()->save(bike,block,"OTHER","Stale",start,end,1)).code);
            UUID buffer=UUID.randomUUID();
            save(bike,buffer,"TURNAROUND","Clean after return",end.plusSeconds(3600),end.plusSeconds(7200),0);
            assertFalse(fleet.available(alias,end.plusSeconds(3600),end.plusSeconds(7200)));
            // Decommission the original listing. Its live alias still owns the physical interval.
            db.update("DELETE FROM rental_schema.rental_listings WHERE id=?",bike);
            assertFalse(fleet.available(alias,start,end));
            tx.executeWithoutResult(t->fleet.remove(owner,alias,block,2));
            tx.executeWithoutResult(t->fleet.remove(owner,alias,block,2));
            assertTrue(fleet.available(alias,start,end));
            assertEquals(List.of("REMOVED","UPDATED","CREATED"),fleet.history(owner,alias,0).items().stream()
                .filter(b->b.id().equals(block)).map(FleetAvailabilityService.Block::action).toList());
            assertThrows(IllegalArgumentException.class,()->fleet.available(alias,end,start));
            listing(bike,owner,garageBike);
            var raceStart=end.plusSeconds(10000);var raceEnd=raceStart.plusSeconds(3600);
            assertEquals(1,race(()->save(bike,UUID.randomUUID(),"TURNAROUND","Clean",raceStart,raceEnd,0),
                    ()->book(alias,raceStart,raceEnd,"PENDING")),"overlapping block and booking both succeeded");
            var later=raceEnd.plusSeconds(3600);
            assertEquals(1,race(()->book(bike,later,later.plusSeconds(60),"PENDING"),
                    ()->book(alias,later,later.plusSeconds(60),"PENDING")),"aliases sold the same physical unit twice");
            UUID unknown=UUID.randomUUID(),secondUnknown=UUID.randomUUID();
            listing(unknown,owner,new UUID(0,0));listing(secondUnknown,owner,new UUID(0,0));
            save(unknown,UUID.randomUUID(),"OTHER","Private",start,end,0);
            assertTrue(fleet.available(secondUnknown,start,end),"zero IDs must not merge unrelated units");
            db.update("UPDATE rental_schema.rental_listings SET agency_id=NULL WHERE id=?",secondUnknown);
            assertTrue(fleet.available(secondUnknown,start,end),"legacy individual public listings still show availability");
            UUID live=book(secondUnknown,start,end,"ACTIVE");
            assertFalse(fleet.available(secondUnknown,start,end));
            db.update("UPDATE rental_schema.bookings SET status='CANCELLED' WHERE id=?",live);
            assertTrue(fleet.available(secondUnknown,start,end),"cancelled rentals release their intervals");
            db.update("UPDATE rental_schema.rental_listings SET status='INACTIVE' WHERE id=?",alias);
            assertThrows(ResponseStatusException.class,()->fleet.available(alias,start,end));
        } finally {
            db.execute("DROP SCHEMA rental_schema CASCADE");
        }
    }

    private void verifyPickupSchedules() {
        var schedules = new PickupScheduleService(db, new com.fasterxml.jackson.databind.ObjectMapper());
        assertEquals(new PickupScheduleService.Snapshot(null, 0), schedules.publicSchedule(bike));
        var day = start.atZone(ZoneId.of("Asia/Kolkata")).getDayOfWeek();
        var hours = new Schedule("Asia/Kolkata", List.of(new Window(day, "08:30", "09:30")));
        var overlap = new Schedule("Asia/Kolkata", List.of(
                new Window(day, "08:00", "10:00"), new Window(day, "09:00", "11:00")));
        assertThrows(ListingFieldException.class, () -> tx.execute(t -> schedules.save(bike, owner, new Update(overlap, 0L))));
        assertThrows(ListingFieldException.class, () -> tx.execute(t ->
                schedules.save(bike, owner, new Update(new Schedule("+05:30", hours.windows()), 0L))));
        var first = tx.execute(t -> schedules.save(bike, owner, new Update(hours, 0L)));
        assertEquals(1,first.revision());
        assertEquals(first,schedules.publicSchedule(alias));
        assertEquals(first,tx.execute(t -> schedules.save(alias, owner, new Update(hours, 0L))));
        assertNull(schedules.publicSchedule(otherBike).schedule());
        assertNull(schedules.publicSchedule(otherAgencyBike).schedule());
        assertThrows(ResponseStatusException.class,()->schedules.ownerSchedule(alias,otherOwner));
        assertThrows(ResponseStatusException.class,()->tx.execute(t -> schedules.save(alias,otherOwner,new Update(hours,1L))));

        assertEquals("startTime",assertThrows(BookingFieldException.class,
                () -> fleet.check(alias,start.minusSeconds(1),end.minusSeconds(1))).getField());
        assertEquals("endTime",assertThrows(BookingFieldException.class,
                () -> fleet.check(alias,start,end)).getField());
        var predicted = fleet.check(alias,start,end.minusSeconds(1));
        assertTrue(predicted.available());
        assertEquals("Asia/Kolkata",predicted.pickupTimeZone());
        assertTrue(predicted.pickupLocalTime().contains("08:30+05:30"));
        assertTrue(fleet.check(otherBike,start,end).available());

        assertThrows(DataIntegrityViolationException.class,()->book(alias,start,end,"PENDING"));
        UUID grandfathered = book(alias,start,end.minusSeconds(1),"PENDING");
        var proposed = new Schedule("Europe/London",List.of(new Window(day,"11:00","18:00")));
        var moved = tx.execute(t -> schedules.save(alias,owner,new Update(proposed,1L)));
        assertEquals(moved,schedules.publicSchedule(bike));
        assertThrows(ResponseStatusException.class,()->tx.execute(t -> schedules.save(bike,owner,new Update(hours,1L))));
        db.update("UPDATE rental_schema.bookings SET status='CONFIRMED' WHERE id=?",grandfathered);
        db.query("SELECT pickup_time_zone,pickup_offset_seconds,return_offset_seconds,lower(rental_period),upper(rental_period) FROM rental_schema.bookings WHERE id=?",
                rs -> {
                    assertTrue(rs.next());
                    assertEquals("Asia/Kolkata",rs.getString(1));
                    assertEquals(19800,rs.getInt(2));
                    assertEquals(19800,rs.getInt(3));
                    assertEquals(start,rs.getTimestamp(4).toInstant());
                    assertEquals(end.minusSeconds(1),rs.getTimestamp(5).toInstant());
                    return null;
                },grandfathered);
        db.update("DELETE FROM rental_schema.bookings WHERE id=?",grandfathered);
        var removed = tx.execute(t -> schedules.save(bike,owner,new Update(null,2L)));
        assertEquals(new PickupScheduleService.Snapshot(null,3),removed);
        assertEquals(removed,schedules.publicSchedule(alias));
        assertThrows(ResponseStatusException.class,()->tx.execute(t -> schedules.save(alias,owner,new Update(hours,0L))));
    }

    private void listing(UUID id, UUID who,UUID motorcycle) {
        db.update("INSERT INTO rental_schema.rental_listings VALUES(?,?,?,?,'Classic','Brand','250','ACTIVE')",id,who,motorcycle,agency);
    }

    private void save(UUID unit, UUID id,String kind,String note,Instant from,Instant to,long revision) {
        tx.executeWithoutResult(t->fleet.save(owner,unit,id,new BlockInput(kind,note,from,to,revision)));
    }

    private UUID book(UUID unit,Instant from,Instant to,String state) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.bookings(id,listing_id,rental_period,status) VALUES(?,?,tstzrange(?,?,'[)'),?)",id,unit,Timestamp.from(from),Timestamp.from(to),state);
        return id;
    }

    private static int race(Runnable first,Runnable second) throws Exception {
        var startTogether=new CountDownLatch(2);
        try(var threads=Executors.newFixedThreadPool(2)) {
            var a=threads.submit(attempt(first,startTogether));var b=threads.submit(attempt(second,startTogether));
            return a.get(10,TimeUnit.SECONDS)+b.get(10,TimeUnit.SECONDS);
        }
    }

    private static Callable<Integer> attempt(Runnable action,CountDownLatch startTogether) {
        return ()->{
            startTogether.countDown();assertTrue(startTogether.await(5,TimeUnit.SECONDS));
            try { action.run();return 1; }
            catch(DataIntegrityViolationException | ScheduleConflict expected) {return 0;}
        };
    }
}
