package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.ridersync.rides.client.GarageRideIdentities;
import com.ridersync.rides.client.GarageRideIdentities.Key;
import com.ridersync.rides.client.GarageRideIdentities.Label;
import com.ridersync.rides.service.RideBikeChoiceService;
import com.ridersync.rides.service.RideBikeChoiceService.Edit;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class RideBikeChoicePostgresTest {
    private final UUID ride=UUID.randomUUID(),secondRide=UUID.randomUUID(),owner=UUID.randomUUID(),rider=UUID.randomUUID();
    private final UUID outsider=UUID.randomUUID(),privateBike=UUID.randomUUID(),primaryBike=UUID.randomUUID();

    @Test
    void optInMembershipWithdrawalAndDeletion() throws Exception {
        String url=System.getenv("RIDE_BIKE_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated empty PostgreSQL database.");
        var ds=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db=new JdbcTemplate(ds);
        db.execute("CREATE SCHEMA rides_schema");
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("""
                    CREATE TABLE rides_schema.rides(id uuid PRIMARY KEY,creator_id uuid,status text);
                    CREATE TABLE rides_schema.ride_participants(id uuid PRIMARY KEY,ride_id uuid REFERENCES rides_schema.rides ON DELETE CASCADE,
                          user_id uuid,status text,UNIQUE(ride_id,user_id));
                    CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,is_active boolean);
                    CREATE TABLE auth_schema.motorcycles(id uuid PRIMARY KEY,user_id uuid,is_primary boolean,plate text);
                    """);
            try(var sql=getClass().getResourceAsStream("/db/migration/V28__ride_bike_choices.sql")) {
                assertNotNull(sql);
                db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
            }
            for (UUID user:List.of(owner,rider,outsider)) db.update("INSERT INTO auth_schema.users VALUES(?,true)",user);
            db.update("INSERT INTO auth_schema.motorcycles VALUES(?,?,true,'PRIVATE-PLATE')",primaryBike,rider);
            db.update("INSERT INTO auth_schema.motorcycles VALUES(?,?,false,'SECOND-PRIVATE-PLATE')",privateBike,rider);
            db.update("INSERT INTO rides_schema.rides(id,creator_id,status) VALUES(?,?,'PUBLISHED'),(?,?,'PUBLISHED')",ride,owner,secondRide,owner);
            db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id,status) VALUES(?,?,?,'ACCEPTED'),(?,?,?,'WAITLISTED'),(?,?,?,'ACCEPTED')",
                    UUID.randomUUID(),ride,rider,UUID.randomUUID(),ride,outsider,UUID.randomUUID(),secondRide,rider);
            var garage=new StubGarage();
            garage.labels.put(new Key(rider,privateBike),new Label("Royal Enfield","Himalayan"));
            var choices=new RideBikeChoiceService(db,garage,new DataSourceTransactionManager(ds));
            var initial=choices.mine(ride,rider);
            assertEquals("NOT_DECIDED",initial.kind());assertFalse(initial.shareWithRide());
            assertEquals("NOT_DECIDED",choices.mine(ride,owner).kind(),"legacy creator need not have a participant row");
            assertThrows(ResponseStatusException.class,()->choices.mine(ride,outsider));
            assertThrows(ResponseStatusException.class,()->choices.shared(ride,outsider,0));
            assertThrows(ResponseStatusException.class,()->choices.save(ride,owner,new Edit("GARAGE",privateBike,null,null,true,choices.mine(ride,owner).revision())));
            var select=new Edit("GARAGE",privateBike,null,null,false,initial.revision());
            choices.save(ride,rider,select);
            choices.save(ride,rider,select);
            assertTrue(choices.shared(ride,owner,0).items().isEmpty());
            assertEquals("NOT_DECIDED",choices.mine(secondRide,rider).kind(),"same bike preference cannot spill across rides");
            var mine=choices.mine(ride,rider);
            assertEquals("Himalayan",mine.model());assertTrue(mine.garageAvailable());
            choices.save(ride,rider,new Edit("GARAGE",privateBike,null,null,true,mine.revision()));
            var shared=choices.shared(ride,owner,0);
            var mapper=new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
            assertEquals(mapper.readTree("{\"items\":[{\"user_id\":\""+rider+"\",\"make\":\"Royal Enfield\",\"model\":\"Himalayan\"}],\"has_more\":false}"),
                    mapper.valueToTree(shared),"shared projection cannot include garage ID, plate, status or choice kind");
            assertTrue(db.queryForObject("SELECT is_primary FROM auth_schema.motorcycles WHERE id=?",Boolean.class,primaryBike));
            assertFalse(db.queryForObject("SELECT is_primary FROM auth_schema.motorcycles WHERE id=?",Boolean.class,privateBike));
            var sharedRevision=choices.mine(ride,rider).revision();
            garage.fail=true;
            assertNull(choices.mine(ride,rider).garageAvailable());
            assertEquals(HttpStatus.SERVICE_UNAVAILABLE,assertThrows(ResponseStatusException.class,()->choices.shared(ride,owner,0)).getStatusCode());
            choices.save(ride,rider,new Edit("GARAGE",privateBike,null,null,false,sharedRevision));
            assertTrue(choices.shared(ride,owner,0).items().isEmpty(),"withdraw even during garage outage");
            garage.fail=false;
            db.update("DELETE FROM auth_schema.motorcycles WHERE id=?",privateBike);
            assertEquals("NOT_DECIDED",choices.mine(ride,rider).kind(),"shared deployment forgets a deleted garage ID");
            mine=choices.mine(ride,rider);
            choices.save(ride,rider,new Edit("BORROWED",null,"Jawa","42",true,mine.revision()));
            assertEquals("42",choices.shared(ride,owner,0).items().getFirst().model());
            var borrowed=choices.mine(ride,rider);
            assertThrows(ResponseStatusException.class,()->choices.save(ride,rider,new Edit("RENTED",null,null,null,true,borrowed.revision())));
            db.update("UPDATE rides_schema.ride_participants SET status='WAITLISTED' WHERE ride_id=? AND user_id=?",ride,rider);
            assertTrue(choices.shared(ride,owner,0).items().isEmpty());
            db.update("UPDATE rides_schema.ride_participants SET status='ACCEPTED' WHERE ride_id=? AND user_id=?",ride,rider);
            assertThrows(ResponseStatusException.class,()->choices.save(ride,rider,new Edit("BORROWED",null,"Jawa","42",true,initial.revision())));
            assertFalse(choices.mine(ride,rider).shareWithRide());
            choices.save(ride,rider,new Edit("RENTED",null,null,null,false,choices.mine(ride,rider).revision()));
            db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,rider);
            assertThrows(ResponseStatusException.class,()->choices.mine(ride,rider));
            assertEquals(0,db.queryForObject("SELECT count(*) FROM rides_schema.ride_bike_choices WHERE ride_id=?",Integer.class,ride));
            db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id,status) VALUES(?,?,?,'ACCEPTED')",UUID.randomUUID(),ride,rider);
            choices.save(ride,rider,new Edit("BORROWED",null,"Beta","Alp",true,choices.mine(ride,rider).revision()));
            db.update("UPDATE auth_schema.users SET is_active=false WHERE id=?",rider);
            assertTrue(choices.shared(ride,owner,0).items().isEmpty());assertThrows(ResponseStatusException.class,()->choices.mine(ride,rider));
            db.update("DELETE FROM auth_schema.users WHERE id=?",rider);
            assertEquals(0,db.queryForObject("SELECT count(*) FROM rides_schema.ride_bike_choices WHERE user_id=?",Integer.class,rider));
            choices.save(ride,owner,new Edit("RENTED",null,"Honda","CB",true,choices.mine(ride,owner).revision()));
            db.update("UPDATE rides_schema.rides SET status='COMPLETED' WHERE id=?",ride);
            assertTrue(choices.shared(ride,owner,0).items().isEmpty());
            assertEquals("NOT_DECIDED",choices.mine(ride,owner).kind());
        } finally {
            db.execute("DROP SCHEMA rides_schema CASCADE");
            db.execute("DROP SCHEMA auth_schema CASCADE");
        }
    }

    static class StubGarage extends GarageRideIdentities {
        final Map<Key,Label> labels=new HashMap<>();
        boolean fail;
        StubGarage() { super("http://localhost","",new ObjectMapper()); }
        @Override public Map<Key,Label> lookup(List<Key> keys) {
            if (fail) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            var result=new HashMap<Key,Label>();
            for (var key:keys) if (labels.containsKey(key)) result.put(key,labels.get(key));
            return result;
        }
    }
}
