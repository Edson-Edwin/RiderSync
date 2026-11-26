package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.service.ClubDutyService;
import com.ridersync.rides.service.ClubRouteLibraryService;
import com.ridersync.rides.service.ClubService;
import com.ridersync.rides.service.ClubService.Duty;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;

class ClubOperationsPostgresTest {
    @Test
    void limitedDutiesExpireAndSavedRoutesProduceIndependentDatedCopies() {
        String url = System.getenv("CLUB_OPERATIONS_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide an empty disposable PostgreSQL database.");
        var source = new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db = new JdbcTemplate(source);
        assertEquals(Boolean.TRUE,db.queryForObject("""
            SELECT to_regnamespace('rides_schema') IS NULL AND to_regnamespace('auth_schema') IS NULL
            """,Boolean.class),"Use an empty disposable database.");
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,full_name text,email text,is_active boolean DEFAULT true,is_verified boolean DEFAULT true)");
            Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            var manager = new DataSourceTransactionManager(source);
            var tx = new TransactionTemplate(manager);
            var clubs = new ClubService(db,mock(AuthServiceClient.class),manager);
            var duties = new ClubDutyService(clubs,db,Clock.systemUTC());
            var routes = new ClubRouteLibraryService(clubs,db,new ObjectMapper().findAndRegisterModules(),Clock.systemUTC());
            UUID owner=account(db,"Nia"), officer=account(db,"Arun"), delegate=account(db,"Uma"), applicant=account(db,"Tom"), outsider=account(db,"Rae");
            UUID club=tx.execute(s->clubs.create(owner,UUID.randomUUID(),"River Club")).id();
            for(UUID user:List.of(officer,delegate)){
                tx.execute(s->clubs.membership(club,user,"request"));
                tx.execute(s->clubs.moderate(club,owner,user,"approve"));
            }
            tx.execute(s->clubs.moderate(club,owner,officer,"promote"));
            tx.execute(s->clubs.membership(club,applicant,"request"));
            assertFalse(clubs.hasDuty(club,officer,Duty.TREASURER));
            forbidden(()->tx.execute(s->clubs.moderate(club,delegate,applicant,"approve")));
            Instant end=Instant.now().plusSeconds(900);
            tx.executeWithoutResult(s->duties.assign(club,owner,delegate,Duty.MEMBERSHIP,end));
            tx.executeWithoutResult(s->duties.assign(club,owner,delegate,Duty.MEMBERSHIP,end));
            var pending=clubs.detail(club,delegate);
            assertTrue(pending.members().stream().anyMatch(m->m.userId().equals(applicant) && m.status().equals("REQUESTED")));
            forbidden(()->tx.execute(s->clubs.moderate(club,delegate,applicant,"promote")));
            forbidden(()->tx.executeWithoutResult(s->duties.assign(club,delegate,applicant,Duty.ROUTES,null)));
            tx.execute(s->clubs.moderate(club,delegate,applicant,"approve"));
            assertEquals(2,duties.board(club,officer,null).audit().size(),"One promotion and one grant");
            assertTrue(duties.board(club,delegate,null).audit().isEmpty());
            db.update("UPDATE rides_schema.club_duties SET expires_at=clock_timestamp()-interval '1 second' WHERE club_id=?",club);
            assertFalse(clubs.hasDuty(club,delegate,Duty.MEMBERSHIP));
            tx.executeWithoutResult(s->duties.assign(club,owner,delegate,Duty.VOLUNTEERS,null));
            var task=new ClubDutyService.Task(UUID.randomUUID(),applicant,"Bring the welcome flags");
            tx.executeWithoutResult(s->duties.assignTask(club,delegate,task));
            assertEquals(1,duties.volunteers(club,applicant).size());
            tx.executeWithoutResult(s->duties.complete(club,applicant,task.id()));
            assertTrue(duties.volunteers(club,delegate).getFirst().completed());
            tx.executeWithoutResult(s->duties.revoke(club,owner,delegate,Duty.VOLUNTEERS));
            assertTrue(duties.volunteers(club,delegate).isEmpty());

            UUID sourceRide=db.queryForObject("INSERT INTO rides_schema.rides(creator_id,title) VALUES(?,'Morning loop') RETURNING id",UUID.class,owner);
            db.update("""
                INSERT INTO rides_schema.waypoints(ride_id,sequence_order,location_name,latitude,longitude)
                VALUES(?,1,'East entrance',12.5,77.4),(?,2,'Ridge',12.7,77.6)
                """,sourceRide,sourceRide);
            UUID id=UUID.randomUUID();
            LocalDate ridden=LocalDate.of(2025,1,4);
            var notes=List.of(new ClubRouteLibraryService.Note(ClubRouteLibraryService.Kind.ENTRANCE,"East gate",ridden),
                              new ClubRouteLibraryService.Note(ClubRouteLibraryService.Kind.FUEL,"Pump by the bridge",ridden));
            var save=new ClubRouteLibraryService.Save("River loop",sourceRide,notes,0L);
            tx.execute(s->routes.save(club,owner,id,save));
            assertEquals(1L,tx.execute(s->routes.save(club,owner,id,save)).revision());
            forbidden(()->tx.execute(s->routes.draft(club,delegate,id,1)));
            forbidden(()->tx.execute(s->routes.list(club,outsider)));
            tx.executeWithoutResult(s->duties.assign(club,owner,delegate,Duty.ROUTES,null));
            var copy=tx.execute(s->routes.draft(club,delegate,id,1));
            assertEquals("East entrance",copy.path("waypoints").get(0).path("name").asText());
            assertTrue(copy.path("description").asText().contains("Pump by the bridge (last ridden 2025-01-04)"));
            copy.put("description","Sunday only");
            var second=tx.execute(s->routes.draft(club,delegate,id,1));
            assertNotEquals(copy.path("description"),second.path("description"));
            assertNotEquals(copy.path("waypoints").get(0).path("id"),second.path("waypoints").get(0).path("id"));
            var edit=new ClubRouteLibraryService.Save("Updated river loop",null,notes,1L);
            tx.execute(s->routes.save(club,delegate,id,edit));
            assertEquals(2L,tx.execute(s->routes.save(club,delegate,id,edit)).revision());
            assertEquals(HttpStatus.CONFLICT,assertThrows(ResponseStatusException.class,
                    ()->tx.execute(s->routes.draft(club,owner,id,1))).getStatusCode());
            tx.execute(s->clubs.moderate(club,owner,delegate,"remove"));
            assertFalse(clubs.hasDuty(club,delegate,Duty.ROUTES));
            assertTrue(duties.board(club,officer,null).audit().stream().anyMatch(a->a.action().equals("ENDED") && a.duty().equals("ROUTES") && a.actorName().equals("Nia")));
            db.update("DELETE FROM rides_schema.club_members WHERE club_id=? AND user_id=?",club,delegate);
            assertTrue(duties.board(club,officer,null).audit().stream().anyMatch(a->a.action().equals("ENDED")
                    && !a.targetName().equals("Former member")));
            db.update("DELETE FROM auth_schema.users WHERE id=?",delegate);
            assertTrue(duties.board(club,officer,null).audit().stream().anyMatch(a->a.action().equals("ENDED")
                    && a.targetName().equals("Former member")));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM rides_schema.club_duties WHERE club_id=? AND user_id=?",Integer.class,club,delegate));
        } finally {
            db.execute("DROP SCHEMA IF EXISTS rides_schema, auth_schema CASCADE");
        }
    }

    private static UUID account(JdbcTemplate db,String name) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,full_name) VALUES(?,?)",id,name);
        return id;
    }
    private static void forbidden(Runnable call) {
        assertEquals(HttpStatus.FORBIDDEN,assertThrows(ResponseStatusException.class,call::run).getStatusCode());
    }
}
