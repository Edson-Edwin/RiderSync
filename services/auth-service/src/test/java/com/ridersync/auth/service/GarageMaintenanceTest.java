package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.ridersync.auth.controller.GarageMaintenanceController;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class GarageMaintenanceTest {
    private final UUID owner=UUID.randomUUID(),stranger=UUID.randomUUID(),bike=UUID.randomUUID();
    private JdbcTemplate db;
    private TransactionTemplate tx;
    private GarageMaintenance garage;

    @Test
    void rejectsUnavailableOrIncorrectInternalCredentialBeforeReadingBody() {
        var json=new ObjectMapper();
        var request=new MockHttpServletRequest();
        var unavailable=new GarageMaintenanceController(null,json,"");
        var enabled=new GarageMaintenanceController(null,json,"a".repeat(32));
        assertEquals(503,assertThrows(ResponseStatusException.class,()->unavailable.identities(null,request)).getStatusCode().value());
        assertEquals(401,assertThrows(ResponseStatusException.class,()->enabled.identities("wrong",request)).getStatusCode().value());
    }

    @Test
    void ownerEnteredHistoryPrivateReminderDispatchAndDeletion() throws Exception {
        String url=System.getenv("GARAGE_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated empty PostgreSQL test database.");
        var ds=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        db=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        garage=new GarageMaintenance(db);
        db.execute("CREATE SCHEMA auth_schema");
        try {
            for(String migration:List.of("V1__init_auth_schema.sql","V13__operational_notices.sql","V17__private_garage_maintenance.sql")) {
                try(var in=getClass().getResourceAsStream("/db/migration/"+migration)) {
                    assertNotNull(in);
                    db.execute(new String(in.readAllBytes(),StandardCharsets.UTF_8));
                }
            }
            db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?,'rider@example.test','test'),(?,'other@example.test','test')",owner,stranger);
            db.update("INSERT INTO auth_schema.motorcycles(id,user_id,make,model,year,license_plate) VALUES(?,?,'Hero','X',2021,'PRIVATE')",bike,owner);
            var empty=garage.read(owner,bike,0,0);
            assertNull(empty.odometerKm());
            assertEquals("Asia/Kolkata",empty.timeZone());
            assertThrows(ResponseStatusException.class,()->garage.read(stranger,bike,0,0));
            assertThrows(ResponseStatusException.class,()->garage.read(owner,bike,-1,0));

            var json=new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
            String key="service-".repeat(5);
            var endpoint=new GarageMaintenanceController(garage,json,key);
            var request=new MockHttpServletRequest();
            request.setContent(json.writeValueAsBytes(new GarageMaintenance.Batch(List.of(
                new GarageMaintenance.Pair(owner,bike),new GarageMaintenance.Pair(stranger,bike),new GarageMaintenance.Pair(owner,bike)))));
            var scoped=endpoint.identities(key,request);
            assertEquals(List.of(new GarageMaintenance.Identity(owner,bike,"Hero","X")),scoped.items());
            assertFalse(json.writeValueAsString(scoped).contains("PRIVATE"));
            db.update("INSERT INTO auth_schema.notice_preferences(user_id,operational_email,time_zone) VALUES(?,true,'Pacific/Honolulu')",owner);
            LocalDate today=garage.read(owner,bike,0,0).today();
            var start=new GarageMaintenance.HistoryInput("ODOMETER",today.minusDays(2).toString(),new BigDecimal("100"),null);
            var reading=UUID.randomUUID();
            tx.executeWithoutResult(t->garage.record(owner,bike,reading,start));
            tx.executeWithoutResult(t->garage.record(owner,bike,reading,start));
            assertEquals(1,garage.read(owner,bike,0,0).history().size());
            assertEquals("OWNER_ENTERED",garage.read(owner,bike,0,0).history().getFirst().source());
            assertThrows(ResponseStatusException.class,()->garage.record(owner,bike,UUID.randomUUID(),
                new GarageMaintenance.HistoryInput("ODOMETER",today.toString(),new BigDecimal("100.1"),null)));
            assertThrows(ResponseStatusException.class,()->garage.record(owner,bike,UUID.randomUUID(),
                new GarageMaintenance.HistoryInput("ODOMETER",today.plusDays(1).toString(),BigDecimal.TEN,null)));

            UUID mistaken=UUID.randomUUID();
            var high=new GarageMaintenance.HistoryInput("ODOMETER",today.toString(),BigDecimal.valueOf(900000),null);
            tx.executeWithoutResult(t->garage.record(owner,bike,mistaken,high));
            assertThrows(ResponseStatusException.class,()->tx.executeWithoutResult(t->garage.removeEntry(stranger,bike,mistaken)));
            tx.executeWithoutResult(t->garage.removeEntry(owner,bike,mistaken));
            tx.executeWithoutResult(t->garage.removeEntry(owner,bike,mistaken));
            assertEquals(100,garage.read(owner,bike,0,0).odometerKm());
            assertThrows(ResponseStatusException.class,()->tx.executeWithoutResult(t->garage.record(owner,bike,mistaken,high)));
            UUID odometerReminder=UUID.randomUUID(),documentReminder=UUID.randomUUID();
            var byKm=new GarageMaintenance.ReminderInput("SERVICE","Chain",today.plusDays(10).toString(),BigDecimal.valueOf(150));
            var byDate=new GarageMaintenance.ReminderInput("DOCUMENT_EXPIRY","Insurance",today.plusDays(1).toString(),null);
            tx.executeWithoutResult(t->garage.schedule(owner,bike,odometerReminder,byKm));
            tx.executeWithoutResult(t->garage.schedule(owner,bike,documentReminder,byDate));
            assertEquals(0,notices());
            assertThrows(ResponseStatusException.class,()->garage.schedule(owner,bike,UUID.randomUUID(),
                new GarageMaintenance.ReminderInput("DOCUMENT_EXPIRY","Insurance",today.toString(),BigDecimal.ONE)));
            tx.executeWithoutResult(t->garage.record(owner,bike,UUID.randomUUID(),
                new GarageMaintenance.HistoryInput("SERVICE",today.toString(),BigDecimal.valueOf(150),"Replaced chain")));
            assertThrows(ResponseStatusException.class,()->tx.executeWithoutResult(t->garage.record(owner,bike,UUID.randomUUID(),
                new GarageMaintenance.HistoryInput("ODOMETER",today.minusDays(1).toString(),BigDecimal.valueOf(160),null))));
            assertEquals(150,garage.read(owner,bike,0,0).odometerKm());
            assertEquals(1,notices());
            tx.executeWithoutResult(t->garage.schedule(owner,bike,odometerReminder,byKm));
            tx.executeWithoutResult(t->garage.dismiss(owner,bike,odometerReminder));
            tx.executeWithoutResult(t->garage.schedule(owner,bike,odometerReminder,byKm));
            assertThrows(ResponseStatusException.class,()->tx.executeWithoutResult(t->garage.schedule(owner,bike,odometerReminder,byDate)));
            var date=garage.read(owner,bike,0,0).reminders().stream().filter(r->r.id().equals(documentReminder)).findFirst().orElseThrow();
            assertEquals("SCHEDULED",date.status());

            // These two zones are exactly one calendar day apart throughout the year.
            db.update("UPDATE auth_schema.notice_preferences SET time_zone='Pacific/Kiritimati' WHERE user_id=?",owner);
            garage.deliverDue();
            garage.deliverDue();
            assertEquals(2,notices());
            assertEquals(0,db.queryForObject("SELECT count(*) FROM auth_schema.operational_notices WHERE email_status<>'IN_APP_ONLY' OR recipient_id<>?",Integer.class,owner));
            var inbox=new OperationalNotices(db).history(owner,0);
            assertTrue(inbox.items().stream().allMatch(n->n.objectType().equals("motorcycle") && n.objectId().equals(bike)));
            assertTrue(new OperationalNotices(db).history(stranger,0).items().isEmpty());
            assertEquals("DISMISSED",garage.read(owner,bike,0,0).reminders().stream().filter(r->r.id().equals(odometerReminder)).findFirst().orElseThrow().status());
            db.update("UPDATE auth_schema.users SET is_active=false WHERE id=?",owner);
            assertTrue(garage.identities(new GarageMaintenance.Batch(List.of(new GarageMaintenance.Pair(owner,bike)))).items().isEmpty());
            assertThrows(ResponseStatusException.class,()->garage.read(owner,bike,0,0));
            db.update("DELETE FROM auth_schema.motorcycles WHERE id=?",bike);
            assertEquals(0,notices());
            assertEquals(0,db.queryForObject("SELECT count(*) FROM auth_schema.garage_history",Integer.class));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM auth_schema.garage_reminders",Integer.class));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM auth_schema.garage_erased_entries",Integer.class));

            UUID secondBike=UUID.randomUUID();
            db.update("INSERT INTO auth_schema.motorcycles(id,user_id,make,model,year) VALUES(?,?,'Hero','Y',2022)",secondBike,stranger);
            tx.executeWithoutResult(t->garage.schedule(stranger,secondBike,UUID.randomUUID(),
                new GarageMaintenance.ReminderInput("SERVICE","Brake check","2001-01-01",null)));
            assertEquals(1,notices());
            db.update("DELETE FROM auth_schema.users WHERE id=?",stranger);
            assertEquals(0,notices());
            assertEquals(0,db.queryForObject("SELECT count(*) FROM auth_schema.garage_reminders",Integer.class));
        } finally {
            db.execute("DROP SCHEMA auth_schema CASCADE");
        }
    }
    private int notices() {return db.queryForObject("SELECT count(*) FROM auth_schema.operational_notices",Integer.class);}
}
