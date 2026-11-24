package com.ridersync.rental;

import com.ridersync.rental.service.BookingFieldException;
import com.ridersync.rental.service.HandoverService;
import com.ridersync.rental.service.HandoverService.CaseInput;
import com.ridersync.rental.service.HandoverService.Checklist;
import com.ridersync.rental.service.HandoverService.Note;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class HandoverPostgresTest {
    private final UUID owner=UUID.randomUUID(), renter=UUID.randomUUID(), listing=UUID.randomUUID();
    private final UUID booking=UUID.randomUUID(), reviewerA=UUID.randomUUID(), reviewerB=UUID.randomUUID();
    private JdbcTemplate db;
    private TransactionTemplate tx;
    private HandoverService service;
    private UUID currentCase;

    @Test
    void pickupReturnDisputeAndErasure() throws Exception {
        String url=System.getenv("HANDOVER_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated blank PostgreSQL test database.");
        var ds=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        db=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        service=new HandoverService(db);
        db.execute("CREATE SCHEMA rental_schema");
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("""
                    CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL);
                    CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid REFERENCES rental_schema.rental_listings,
                        renter_user_id uuid NOT NULL,status text NOT NULL);
                    CREATE TABLE rental_schema.booking_status_history(booking_id uuid REFERENCES rental_schema.bookings,status text,changed_at timestamptz);
                    """);
            try(var sql=getClass().getResourceAsStream("/db/migration/V18__handover_evidence.sql")) {
                assertNotNull(sql);
                db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
            }
            db.update("INSERT INTO rental_schema.rental_listings VALUES(?,?)",listing,owner);
            newBooking(booking,renter,"PENDING");
            assertThrows(ResponseStatusException.class,()->service.summary(booking,reviewerA,true));
            assertThrows(BookingFieldException.class,()->save("PICKUP",1,owner,90,"Mirror scuff"));
            db.update("UPDATE rental_schema.bookings SET status='CONFIRMED' WHERE id=?",booking);
            assertThrows(IllegalArgumentException.class,()->write(()->service.submit(booking,owner,"PICKUP",1,
                    new Checklist(new BigDecimal("33.7"),BigDecimal.TEN,"Helmet","None",List.of()))));
            save("PICKUP",1,owner,90,"Mirror scuff");
            save("PICKUP",1,owner,90,"Mirror scuff");
            ack("PICKUP",1,owner);
            save("PICKUP",2,renter,100,"Mirror and left panel");
            assertThrows(BookingFieldException.class,()->ack("PICKUP",1,renter));
            ack("PICKUP",2,renter);
            assertNull(service.summary(booking,owner,false).revisions().get(1).ownerAcknowledgedAt());
            ack("PICKUP",2,owner);
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->db.update(
                    "UPDATE rental_schema.handover_revisions SET damage='Silent edit' WHERE booking_id=?",booking));
            assertThrows(BookingFieldException.class,()->save("PICKUP",3,owner,105,"Edited after agreement"));
            // Settle a pickup discrepancy first. A new return incident later needs its own private case.
            var pickupCase = new CaseInput("PICKUP",2,"Incorrect pickup note.");
            write(()->service.open(booking,owner,pickupCase));
            UUID priorCase = service.summary(booking,owner,false).dispute().caseId();
            write(()->service.escalate(booking,priorCase,owner,new Note("Inspect pickup.")));
            write(()->service.claim(booking,priorCase,reviewerA));
            write(()->service.resolve(booking,priorCase,reviewerA,new Note("Pickup discrepancy settled.")));
            assertThrows(BookingFieldException.class,()->write(()->service.open(booking,renter,new CaseInput("PICKUP",2,"Reopen"))));
            db.update("UPDATE rental_schema.bookings SET status='ACTIVE' WHERE id=?",booking);
            assertThrows(BookingFieldException.class,()->save("RETURN",1,owner,99,"Scratch"));
            save("RETURN",1,owner,120,"New scratch");
            ack("RETURN",1,renter);
            ack("RETURN",1,owner);
            ack("RETURN",1,owner);
            assertTrue(service.summary(booking,owner,false).expiresAt().isAfter(Instant.now()));
            var complaint=new CaseInput("RETURN",1,"Compare the scratch with our signed pickup.");
            write(()->service.open(booking,renter,complaint));
            write(()->service.open(booking,renter,complaint));
            var next = service.summary(booking,owner,false);
            currentCase = next.dispute().caseId();
            assertNotEquals(priorCase,currentCase);
            assertEquals(1,next.previousDisputes().size());
            assertEquals(priorCase,next.previousDisputes().getFirst().caseId());
            assertEquals("Pickup discrepancy settled.",next.previousDisputes().getFirst().history().getLast().note());
            assertEquals("PICKUP",next.previousDisputes().getFirst().history().getFirst().stage());
            assertThrows(BookingFieldException.class,()->write(()->service.escalate(booking,priorCase,renter,new Note("Wrong case"))));
            assertThrows(BookingFieldException.class,()->write(()->service.respond(booking,priorCase,owner,false,UUID.randomUUID(),new Note("Stale response"))));
            assertNull(next.expiresAt(),"unresolved disputes preserve evidence");
            assertThrows(ResponseStatusException.class,()->write(()->service.claim(booking,currentCase,reviewerA)));
            assertEquals(0,service.queue(reviewerA,0).items().size());
            write(()->service.escalate(booking,currentCase,renter,new Note("Please investigate.")));
            assertTrue(service.queue(owner,0).items().isEmpty(),"a party with an admin role cannot claim their case");
            assertThrows(BookingFieldException.class,()->write(()->service.claim(booking,priorCase,reviewerA)));
            assertEquals(currentCase,service.queue(reviewerA,0).items().getFirst().caseId());
            UUID assigned=claimConcurrently();
            assertTrue(service.summary(booking,assigned,true).previousDisputes().isEmpty());
            assertTrue(service.summary(booking,assigned,true).dispute().history().stream().noneMatch(a -> "Pickup discrepancy settled.".equals(a.note())));
            assertThrows(BookingFieldException.class,()->write(()->service.resolve(booking,priorCase,assigned,new Note("Stale decision"))));
            UUID other=assigned.equals(reviewerA) ? reviewerB : reviewerA;
            assertTrue(service.queue(other,0).items().isEmpty());
            assertThrows(ResponseStatusException.class,()->service.summary(booking,other,true));
            assertThrows(ResponseStatusException.class,()->service.summary(booking,assigned,false));
            assertEquals(List.of("Mirror and left panel","New scratch"),
                    service.summary(booking,assigned,true).revisions().stream().map(HandoverService.Evidence::damage).toList());
            UUID response=UUID.randomUUID();
            write(()->service.respond(booking,currentCase,owner,false,response,new Note("The marks were present at pickup.")));
            write(()->service.respond(booking,currentCase,owner,false,response,new Note("The marks were present at pickup.")));
            assertThrows(BookingFieldException.class,()->write(()->service.respond(booking,currentCase,owner,false,response,new Note("Silent change"))));
            assertThrows(ResponseStatusException.class,()->write(()->service.resolve(booking,currentCase,other,new Note("Unauthorized"))));
            // Switch from split identity to the shared deployment. A demoted reviewer must lose
            // access immediately, and the remaining reviewer must be able to claim the case.
            db.execute("CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,role text,is_active boolean NOT NULL DEFAULT true)");
            db.update("INSERT INTO auth_schema.users(id,role) VALUES(?,'ROLE_USER'),(?,'ROLE_USER'),(?,'ROLE_USER'),(?,'ROLE_ADMIN')",
                    owner,renter,assigned,other);
            assertThrows(ResponseStatusException.class,()->service.summary(booking,assigned,true));
            assertThrows(ResponseStatusException.class,()->write(()->service.claim(booking,currentCase,assigned)));
            assertEquals(1,service.queue(other,0).items().size());
            write(()->service.claim(booking,currentCase,other));
            db.update("UPDATE auth_schema.users SET is_active=false WHERE id=?",owner);
            assertThrows(ResponseStatusException.class,()->service.summary(booking,owner,false));
            db.update("UPDATE auth_schema.users SET is_active=true WHERE id=?",owner);
            write(()->service.resolve(booking,currentCase,other,new Note("Pickup evidence already shows this damage.")));
            assertThrows(ResponseStatusException.class,()->service.summary(booking,other,true));
            var closed=service.summary(booking,renter,false);
            assertEquals("RESOLVED",closed.dispute().status());
            assertEquals(List.of("OPENED","ESCALATED","CLAIMED","RESPONDED","UNASSIGNED","CLAIMED","RESOLVED"),
                    closed.dispute().history().stream().map(HandoverService.Action::action).toList());
            assertTrue(closed.expiresAt().isAfter(Instant.now()));
            assertEquals("ACTIVE",closed.bookingStatus(),"evidence cannot manufacture a booking state or financial action");
            ageResolvedEvidence();
            assertTrue(service.summary(booking,renter,false).evidenceExpired());
            assertTrue(service.summary(booking,renter,false).revisions().isEmpty(),"deny reads even before the janitor runs");
            assertThrows(BookingFieldException.class,()->write(()->service.open(booking,renter,complaint)));
            write(service::eraseExpired);
            assertEquals(0,count("handover_revisions"));assertEquals(0,count("handover_acknowledgments"));
            assertEquals(0,count("handover_dispute_history"));assertEquals(0,count("handover_disputes"));
            assertTrue(service.summary(booking,owner,false).evidenceExpired(),"persist deadline after deleting private evidence");
            var legacy=UUID.randomUUID();
            newBooking(legacy,renter,"COMPLETED");
            assertTrue(service.summary(legacy,owner,false).evidenceExpired(),"unknown historical return time is closed for evidence");
            var samePerson=UUID.randomUUID();
            newBooking(samePerson,owner,"CONFIRMED");
            write(()->service.submit(samePerson,owner,"PICKUP",1,form(100,"Neither role signed")));
            assertThrows(BookingFieldException.class,()->write(()->service.acknowledge(samePerson,owner,"PICKUP",1)));
        } finally {
            db.execute("DROP SCHEMA rental_schema CASCADE");
            db.execute("DROP SCHEMA auth_schema CASCADE");
        }
    }

    private void newBooking(UUID id,UUID tenant,String status) {
        db.update("INSERT INTO rental_schema.bookings VALUES(?,?,?,?)",id,listing,tenant,status);
    }
    private Checklist form(int km,String damage) {
        return new Checklist(BigDecimal.TEN,BigDecimal.valueOf(km),"Helmet",damage,List.of());
    }
    private void save(String stage,int revision,UUID person,int km,String damage) {
        write(()->service.submit(booking,person,stage,revision,form(km,damage)));
    }
    private void ack(String stage,int revision,UUID person) {
        write(()->service.acknowledge(booking,person,stage,revision));
    }
    private void write(Runnable action) { tx.executeWithoutResult(t->action.run()); }
    private int count(String fixedTable) {
        return db.queryForObject("SELECT count(*) FROM rental_schema."+fixedTable,Integer.class);
    }
    private UUID claimConcurrently() throws Exception {
        var bothReady=new CountDownLatch(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(contender(reviewerA,bothReady));
            var second=pool.submit(contender(reviewerB,bothReady));
            boolean wonA=first.get(10,TimeUnit.SECONDS);
            boolean wonB=second.get(10,TimeUnit.SECONDS);
            assertNotEquals(wonA,wonB,"exactly one assigned reviewer");
            return wonA ? reviewerA : reviewerB;
        }
    }
    private Callable<Boolean> contender(UUID reviewer,CountDownLatch ready) {
        return ()->{
            ready.countDown();assertTrue(ready.await(5,TimeUnit.SECONDS));
            try { write(()->service.claim(booking,currentCase,reviewer)); return true; }
            catch (BookingFieldException alreadyAssigned) { return false; }
        };
    }
    private void ageResolvedEvidence() {
        db.update("UPDATE rental_schema.handover_evidence_windows SET returned_at=now()-interval '50 days' WHERE booking_id=?",booking);
        db.update("UPDATE rental_schema.handover_disputes SET status='RESOLVED',resolved_at=now()-interval '31 days' WHERE booking_id=?",booking);
    }
}
