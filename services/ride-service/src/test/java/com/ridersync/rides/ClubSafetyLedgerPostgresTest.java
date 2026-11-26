package com.ridersync.rides;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.service.*;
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

class ClubSafetyLedgerPostgresTest {
    @Test
    void privateAssignmentsTreasurerConfirmationsAndConsentedExactSplits() {
        String url=System.getenv("CLUB_SAFETY_LEDGER_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a disposable empty PostgreSQL database.");
        var ds=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db=new JdbcTemplate(ds);
        assertEquals(true,db.queryForObject("SELECT to_regnamespace('rides_schema') IS NULL AND to_regnamespace('auth_schema') IS NULL",Boolean.class));
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,full_name text NOT NULL,is_active boolean DEFAULT true,is_verified boolean DEFAULT true)");
            Flyway.configure().dataSource(ds).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            var manager=new DataSourceTransactionManager(ds);
            var tx=new TransactionTemplate(manager);
            var clubs=new ClubService(db,mock(AuthServiceClient.class),manager);
            UUID owner=account(db,"Owner"), rider=account(db,"Reporting rider"), other=account(db,"Other member"),
                 officer=account(db,"Second officer"), outsider=account(db,"Outsider");
            UUID club=tx.execute(s->clubs.create(owner,UUID.randomUUID(),"Safety and ledger club")).id();
            for(UUID member:List.of(rider,officer,other)) db.update("""
                INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status,role)
                SELECT ?,id,full_name,'ACCEPTED',? FROM auth_schema.users WHERE id=?
                """,club,member.equals(officer)?"ORGANIZER":"MEMBER",member);
            var reports=new ClubIncidentService(db,clubs);
            UUID id=UUID.randomUUID();
            denied(HttpStatus.BAD_REQUEST,()->tx.executeWithoutResult(s->reports.submit(club,rider,id,
                new ClubIncidentService.Intake("HARASSMENT","Private fixture",owner,owner))));
            var request=new ClubIncidentService.Intake("HARASSMENT","Private fixture",owner,officer);
            tx.executeWithoutResult(s->reports.submit(club,rider,id,request));
            tx.executeWithoutResult(s->reports.submit(club,rider,id,request));
            UUID subjectReport=UUID.randomUUID();
            tx.executeWithoutResult(s->reports.submit(club,rider,subjectReport,
                    new ClubIncidentService.Intake("NEAR_MISS","Masked on erasure",other,officer)));
            assertTrue(reports.list(club,owner).isEmpty());
            assertTrue(reports.list(club,other).isEmpty());
            denied(HttpStatus.FORBIDDEN,()->reports.list(club,outsider));
            assertEquals(2,reports.list(club,officer).size());
            assertNull(reports.summaries(club,officer,0).get(0).description());
            assertTrue(reports.summaries(club,officer,1).isEmpty());
            assertEquals("Private fixture",reports.detail(club,officer,id).description());
            reports.detail(club,rider,id);
            String readCount = "SELECT read_count FROM rides_schema.club_incident_access WHERE report_id=? AND reviewer_id=?";
            assertEquals(2L, db.queryForObject(readCount, Long.class, id, officer));
            assertEquals(1L, db.queryForObject(readCount, Long.class, subjectReport, officer));
            assertEquals(0, db.queryForObject("SELECT count(*) FROM rides_schema.club_incident_access WHERE reviewer_id<>?", Integer.class, officer));
            db.update("UPDATE rides_schema.club_incident_access SET last_read_at=now()-interval '91 days' WHERE report_id=?", subjectReport);
            reports.purgeAccessHistory();
            assertEquals(1, db.queryForObject("SELECT count(*) FROM rides_schema.club_incident_access", Integer.class));
            denied(HttpStatus.NOT_FOUND,()->reports.detail(club,owner,id));
            denied(HttpStatus.NOT_FOUND,()->tx.executeWithoutResult(s->reports.respond(club,owner,id,"wrong reviewer")));
            tx.executeWithoutResult(s->clubs.moderate(club,owner,officer,"demote"));
            assertNull(reports.list(club,rider).get(0).reviewerId());
            assertTrue(reports.list(club,officer).isEmpty());
            tx.executeWithoutResult(s->reports.reassign(club,rider,id,other));
            tx.executeWithoutResult(s->reports.respond(club,other,id,"Follow-up arranged."));
            assertEquals("Follow-up arranged.",reports.detail(club,rider,id).response());
            assertEquals(0,db.queryForObject("SELECT count(*) FROM rides_schema.club_activity WHERE message ILIKE '%fixture%' OR message ILIKE '%arranged%'",Integer.class));

            var ledger=new ClubLedgerService(db,clubs);
            LocalDate due=LocalDate.of(2027,1,1);
            denied(HttpStatus.FORBIDDEN,()->tx.executeWithoutResult(s->ledger.renewal(club,other,rider,due,100L,false)));
            db.update("INSERT INTO rides_schema.club_duties(club_id,user_id,duty) VALUES(?,?,'TREASURER')",club,other);
            tx.executeWithoutResult(s->ledger.renewal(club,other,rider,due,12500L,false));
            denied(HttpStatus.CONFLICT,()->tx.executeWithoutResult(s->ledger.renewal(club,other,rider,due,100L,true)));
            tx.executeWithoutResult(s->ledger.renewal(club,other,rider,due,12500L,true));
            denied(HttpStatus.CONFLICT,()->tx.executeWithoutResult(s->ledger.renewal(club,other,rider,due,12600L,false)));
            assertEquals(other,ledger.ledger(club,rider).renewals().get(0).confirmedBy());
            assertTrue(ledger.ledger(club,officer).renewals().isEmpty());
            db.update("UPDATE rides_schema.club_duties SET expires_at=clock_timestamp()-interval '1 second' WHERE club_id=? AND user_id=?",club,other);
            assertFalse(ledger.ledger(club,other).canManage());
            assertTrue(ledger.ledger(club,other).renewals().isEmpty());

            UUID ride=db.queryForObject("INSERT INTO rides_schema.rides(creator_id,title,status,privacy) VALUES(?,'Hill trip','PUBLISHED','PRIVATE') RETURNING id",UUID.class,owner);
            db.update("INSERT INTO rides_schema.club_ride_links(club_id,ride_id) VALUES(?,?)",club,ride);
            for(UUID m:List.of(rider,other)) db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES(?,?,'ACCEPTED')",ride,m);
            UUID expense=UUID.randomUUID();
            var proposal=new ClubLedgerService.NewExpense(ride,"Parking",101L);
            tx.executeWithoutResult(s->ledger.create(club,owner,expense,proposal));
            assertTrue(ledger.ledger(club,owner).expenses().get(0).shares().isEmpty());
            assertTrue(ledger.ledger(club,officer).expenses().isEmpty());
            denied(HttpStatus.NOT_FOUND,()->tx.executeWithoutResult(s->ledger.participate(club,officer,expense,true)));
            denied(HttpStatus.CONFLICT,()->tx.executeWithoutResult(s->ledger.close(club,owner,expense)));
            for(UUID m:List.of(rider,rider,other,owner)) tx.executeWithoutResult(s->ledger.participate(club,m,expense,true));
            tx.executeWithoutResult(s->ledger.participate(club,owner,expense,false));
            denied(HttpStatus.FORBIDDEN,()->tx.executeWithoutResult(s->ledger.close(club,rider,expense)));
            tx.executeWithoutResult(s->ledger.close(club,owner,expense));
            tx.executeWithoutResult(s->ledger.close(club,owner,expense));
            denied(HttpStatus.CONFLICT,()->tx.executeWithoutResult(s->ledger.participate(club,rider,expense,false)));
            var finalized=ledger.ledger(club,rider).expenses().get(0);
            assertNotNull(finalized.closedAt());
            assertEquals(List.of(50L,51L),finalized.shares().stream().map(ClubLedgerService.Share::amountMinor).sorted().toList());
            UUID tripProposal=UUID.randomUUID(), clubProposal=UUID.randomUUID();
            tx.executeWithoutResult(s->ledger.create(club,rider,tripProposal,proposal));
            tx.executeWithoutResult(s->ledger.create(club,other,clubProposal,proposal));
            db.update("DELETE FROM rides_schema.ride_participants WHERE user_id=? AND ride_id=?",rider,ride);
            assertEquals(1,db.queryForObject("SELECT count(*) FROM rides_schema.club_expense_cancellations WHERE expense_id=?",Integer.class,tripProposal));
            db.update("DELETE FROM rides_schema.club_members WHERE club_id=? AND user_id=?",club,other);
            assertEquals(1,db.queryForObject("SELECT count(*) FROM rides_schema.club_expense_cancellations WHERE expense_id=?",Integer.class,clubProposal));
            assertEquals(1,ledger.page(club,owner,0).expenses().size());
            assertTrue(ledger.page(club,owner,1).expenses().isEmpty());
            assertTrue(ledger.ledger(club,rider).expenses().isEmpty());
            db.update("DELETE FROM auth_schema.users WHERE id=?",other);
            assertNull(reports.detail(club,rider,subjectReport).subjectId());
            assertNull(reports.detail(club,rider,id).reviewerId());
            db.update("DELETE FROM rides_schema.club_members WHERE club_id=? AND user_id=?",club,rider);
            assertEquals(101L,ledger.ledger(club,owner).expenses().get(0).shares().stream().mapToLong(ClubLedgerService.Share::amountMinor).sum());
            db.update("""
                INSERT INTO rides_schema.club_incidents(id,club_id,reporter_id,reviewer_id,alternate,category,description,created_at)
                SELECT gen_random_uuid(),?,?,?,false,'NEAR_MISS',repeat('a',3000),now()-day*interval '1 day'
                FROM generate_series(1,365) day
                """,club,officer,owner);
            var oldHistory=reports.list(club,owner);
            var summaries=reports.summaries(club,owner,0);
            assertEquals(365,oldHistory.size()); assertEquals(25,summaries.size());
            assertEquals(1095000,oldHistory.stream().mapToInt(item->item.description().length()).sum());
            assertTrue(summaries.stream().allMatch(item->item.description()==null && item.response()==null));
            assertEquals(15,reports.summaries(club,owner,14).size());
        } finally {
            db.execute("DROP SCHEMA IF EXISTS rides_schema,auth_schema CASCADE");
        }
    }
    private static UUID account(JdbcTemplate db,String name) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,full_name) VALUES(?,?)",id,name);
        return id;
    }
    private static void denied(HttpStatus code,Runnable call) {
        assertEquals(code,assertThrows(ResponseStatusException.class,call::run).getStatusCode());
    }
}
