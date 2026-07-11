package com.ridersync.rental;

import com.ridersync.rental.service.FleetAvailabilityService;
import com.ridersync.rental.service.FleetAvailabilityService.BlockInput;
import com.ridersync.rental.service.FleetAvailabilityService.ScheduleConflict;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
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
            try (var sql=getClass().getResourceAsStream("/db/migration/V17__fleet_availability.sql")) {
                assertNotNull(sql);
                db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
            }
            db.update("INSERT INTO rental_schema.agencies VALUES(?,NULL)",agency);
            listing(bike,owner,garageBike);listing(alias,owner,garageBike);
            listing(otherBike,owner,UUID.randomUUID());listing(otherAgencyBike,otherOwner,garageBike);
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

    private void listing(UUID id, UUID who,UUID motorcycle) {
        db.update("INSERT INTO rental_schema.rental_listings VALUES(?,?,?,?,'Classic','Brand','250','ACTIVE')",id,who,motorcycle,agency);
    }

    private void save(UUID unit, UUID id,String kind,String note,Instant from,Instant to,long revision) {
        tx.executeWithoutResult(t->fleet.save(owner,unit,id,new BlockInput(kind,note,from,to,revision)));
    }

    private UUID book(UUID unit,Instant from,Instant to,String state) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.bookings VALUES(?,?,tstzrange(?,?,'[)'),?)",id,unit,Timestamp.from(from),Timestamp.from(to),state);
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
