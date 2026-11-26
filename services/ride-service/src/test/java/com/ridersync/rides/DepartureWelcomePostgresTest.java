package com.ridersync.rides;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.service.*;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;

class DepartureWelcomePostgresTest {
    @Test
    void separateRidersCanHandOverAndMeetWithRevocationAndReplay() {
        var url = System.getenv("CLUB_DEPARTURE_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Set a dedicated empty PostgreSQL database.");
        var source=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db=new JdbcTemplate(source);
        assertTrue(db.queryForObject("SELECT to_regnamespace('auth_schema') IS NULL AND to_regnamespace('rides_schema') IS NULL",Boolean.class));
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,full_name text,is_active boolean DEFAULT true,is_verified boolean DEFAULT true)");
            Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            var manager=new DataSourceTransactionManager(source);
            var tx=new TransactionTemplate(manager);
            var clubs=new ClubService(db,mock(AuthServiceClient.class),manager);
            var welcome=new ClubWelcomeService(db,clubs);
            var board=new DepartureBoardService(db);
            var owner=UUID.randomUUID(); var co=UUID.randomUUID(); var newcomer=UUID.randomUUID();
            var sweep=UUID.randomUUID(); var outside=UUID.randomUUID();
            for (UUID id:List.of(owner,co,newcomer,sweep,outside))
                db.update("INSERT INTO auth_schema.users(id,full_name) VALUES(?,?)",id,"Member "+id);
            UUID club=tx.execute(s->clubs.create(owner,UUID.randomUUID(),"Departure club")).id();
            for(UUID member:List.of(co,newcomer,sweep))
                db.update("INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status) VALUES(?,?,?,'ACCEPTED')",club,member,"Rider "+member);
            UUID ride=db.queryForObject("""
                INSERT INTO rides_schema.rides(creator_id,title,status,privacy,scheduled_at,immediate_departure)
                VALUES(?,'Sunday','PUBLISHED','PRIVATE',now()+interval '1 day',false) RETURNING id
                """,UUID.class,owner);
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,role) VALUES(?,?,'CO_LEADER'),(?,?,'RIDER'),(?,?,'SWEEP')",ride,co,ride,newcomer,ride,sweep);
            var roll=new RideRollCallService(db);
            var enabled=tx.execute(s->roll.act(ride,owner,RideRollCallService.Action.ENABLE,0,null,null,null));
            var late=tx.execute(s->roll.act(ride,newcomer,RideRollCallService.Action.RSVP_LATE,enabled.revision(),null,null,null));
            tx.execute(s->roll.act(ride,co,RideRollCallService.Action.CONFIRM,late.revision(),null,null,null));
            var counts=board.read(ride,owner);
            assertEquals(1,counts.checkedIn()); assertEquals(1,counts.joiningLater()); assertEquals(2,counts.awaitingConfirmation());
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,role) VALUES(?,?,'RIDER')",ride,outside);
            assertEquals(3,board.read(ride,co).awaitingConfirmation());
            var revision=roll.read(ride,owner).revision();
            tx.execute(s->roll.act(ride,outside,RideRollCallService.Action.CONFIRM,revision,null,null,null));
            assertEquals(2,board.read(ride,co).checkedIn());
            db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,outside);
            denied(()->board.read(ride,newcomer));
            UUID task=UUID.randomUUID();
            var input=new DepartureBoardService.TaskInput(newcomer,sweep,"Confirm meeting entrance");
            tx.execute(s->board.assign(ride,owner,task,input));
            assertEquals(1,tx.execute(s->board.assign(ride,owner,task,input)).followUps().size());
            assertEquals(sweep,board.read(ride,co).followUps().get(0).assigneeId());
            tx.execute(s->board.resolve(ride,sweep,task,true));
            assertTrue(board.read(ride,owner).followUps().get(0).resolved());
            tx.execute(s->board.resolve(ride,co,task,false));
            db.update("UPDATE rides_schema.ride_participants SET role='RIDER' WHERE ride_id=? AND user_id=?",ride,sweep);
            assertNull(board.read(ride,co).followUps().get(0).assigneeId());
            denied(()->board.read(ride,sweep));
            tx.execute(s->board.reassign(ride,co,task,co));

            var card=new ClubWelcomeService.Card("West gate","Hand signals","Touring pace","Pass on signal","Wait at the next agreed stop");
            denied(()->tx.execute(s->welcome.save(club,newcomer,card)));
            tx.execute(s->welcome.save(club,owner,card));
            assertEquals(card,welcome.read(club,newcomer).card());
            denied(()->welcome.read(club,outside));
            tx.execute(s->welcome.link(club,owner,ride));
            assertEquals(ride,welcome.read(club,newcomer).rides().get(0).id());
            assertEquals(1,tx.execute(s->welcome.request(club,ride,newcomer)).requests().size());
            assertEquals(1,tx.execute(s->welcome.request(club,ride,newcomer)).requests().size());
            assertThrows(ResponseStatusException.class,()->tx.execute(s->welcome.accept(club,ride,newcomer,newcomer)));
            tx.execute(s->welcome.accept(club,ride,co,newcomer));
            assertEquals(co,tx.execute(s->welcome.accept(club,ride,co,newcomer)).requests().get(0).buddyId());
            assertThrows(ResponseStatusException.class,()->tx.execute(s->welcome.accept(club,ride,sweep,newcomer)));
            assertEquals("West gate",welcome.meetings(ride,newcomer).get(0).landmark());
            assertEquals("Rider "+newcomer,welcome.meetings(ride,co).get(0).partnerName());
            assertTrue(welcome.meetings(ride,outside).isEmpty());
            db.update("UPDATE rides_schema.club_members SET status='REMOVED' WHERE club_id=? AND user_id=?",club,co);
            assertTrue(welcome.meetings(ride,co).isEmpty());
            assertNull(welcome.list(club,ride,newcomer).requests().get(0).buddyId());
            db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,newcomer);
            assertTrue(welcome.list(club,ride,sweep).requests().isEmpty());
            assertTrue(board.read(ride,owner).followUps().isEmpty());
            // Active roll call keeps removed riders outstanding. Both leader views must agree.
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status) VALUES(?,?,'RIDER','ACCEPTED')",ride,outside);
            UUID open=UUID.randomUUID();
            tx.execute(s->board.assign(ride,owner,open,new DepartureBoardService.TaskInput(outside,co,"Private note")));
            db.update("UPDATE rides_schema.rides SET status='ACTIVE' WHERE id=?",ride);
            var before=board.read(ride,owner);
            db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,outside);
            var after=board.read(ride,co);
            assertEquals(before.awaitingConfirmation(),after.awaitingConfirmation());
            assertTrue(after.members().stream().anyMatch(m->m.userId().equals(outside) && m.role().equals("FORMER_RIDER")));
            var retained=after.followUps().get(0);
            assertEquals(open,retained.id()); assertFalse(retained.resolved()); assertEquals(co,retained.assigneeId());
            assertFalse(retained.note().contains("Private"));
            assertTrue(tx.execute(s->board.resolve(ride,co,open,true)).followUps().get(0).resolved());
        } finally { db.execute("DROP SCHEMA IF EXISTS rides_schema,auth_schema CASCADE"); }
    }
    private static void denied(Runnable action) {
        assertEquals(403,assertThrows(ResponseStatusException.class,action::run).getStatusCode().value());
    }
}
