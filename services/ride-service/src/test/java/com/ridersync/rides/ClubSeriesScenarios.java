package com.ridersync.rides;

import com.ridersync.rides.service.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

public class ClubSeriesScenarios {
    public static void verify(ClubSeriesService service, ClubService clubs, JdbcTemplate db, TransactionTemplate tx) {
        UUID owner=UUID.randomUUID(), member=UUID.randomUUID(), visitor=UUID.randomUUID();
        UUID club=UUID.randomUUID(), ride=UUID.randomUUID(), request=UUID.randomUUID();
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class))) {
            for(var id:List.of(owner,member,visitor)) db.update("INSERT INTO auth_schema.users(id,email,hashed_password,is_verified) VALUES(?,?,'unused',true)",id,id+"@example.test");
        }
        db.update("INSERT INTO rides_schema.clubs(id,name,owner_id,created_by,request_id) VALUES(?,?,?,?,?)",
                club,"Club "+club,owner,owner,UUID.randomUUID());
        db.update("""
                INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status,role) VALUES
                  (?,?,'Leader','ACCEPTED','OWNER'),(?,?,'Friend','ACCEPTED','MEMBER'),(?,?,'Visitor','REQUESTED','MEMBER')
                """,club,owner,club,member,club,visitor);
        db.update("""
                INSERT INTO rides_schema.rides(id,creator_id,title,description,status,privacy,required_gear,join_code)
                VALUES(?,?,'Sunday circuit','Private gate code','PLANNED','PRIVATE','Personal gear note',?)
                """,ride,owner,UUID.randomUUID().toString().substring(0,8));
        db.update("""
                INSERT INTO rides_schema.waypoints(ride_id,sequence_order,location_name,latitude,longitude,stop_kind,dwell_minutes,stop_facilities)
                VALUES(?,0,'Kochi',9.9,76.2,NULL,NULL,NULL),(?,1,'Tea stop',10,76,'REST',15,'Personal contact'),(?,2,'Kochi',9.9,76.2,NULL,NULL,NULL)
                """,ride,ride,ride);
        db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES(?,?)",ride,owner);
        db.update("INSERT INTO rides_schema.ride_drafts(owner_id,revision,draft) VALUES(?,1,'{\"title\":\"Existing private draft\"}')",owner);
        var first=OffsetDateTime.now(ZoneOffset.UTC).plusDays(10).truncatedTo(ChronoUnit.MINUTES);
        var input=new ClubSeriesService.Create(request,ride,first,4);
        var series=tx.execute(t->service.create(club,owner,input));
        assertEquals(series.id(),tx.execute(t->service.create(club,owner,input)).id());
        assertEquals(4,series.occurrences().size());
        assertEquals(first.plusWeeks(3).toInstant(),series.occurrences().get(3).scheduledAt());
        assertEquals(1,service.list(club,member,null).size());
        assertThrows(ResponseStatusException.class,()->service.list(club,visitor,null));
        var second=series.occurrences().get(1);
        assertThrows(ResponseStatusException.class,()->tx.execute(t->service.draft(club,series.id(),second.id(),member,1)));
        var draft=tx.execute(t->service.draft(club,series.id(),second.id(),owner,1));
        assertEquals("PRIVATE",draft.path("privacy").asText());
        assertFalse(draft.path("send_invites").asBoolean());
        assertEquals(first.plusWeeks(1).toInstant().toString(),draft.path("scheduled_at").asText());
        assertEquals("Tea stop",draft.at("/waypoints/1/name").asText());
        assertEquals(15,draft.at("/waypoints/1/stop_plan/dwell_minutes").asInt());
        for(String personal:List.of("Personal contact","Private gate code","Personal gear note",owner.toString(),"join_code","participants"))
            assertFalse(draft.toString().contains(personal));
        assertEquals("Existing private draft",db.queryForObject("SELECT draft->>'title' FROM rides_schema.ride_drafts WHERE owner_id=?",String.class,owner));
        tx.execute(t->service.edit(club,series.id(),second.id(),owner,new ClubSeriesService.Edit(1L,"SKIPPED",null)));
        assertThrows(ResponseStatusException.class,()->tx.execute(t->service.draft(club,series.id(),second.id(),owner,2)));
        assertThrows(ResponseStatusException.class,()->tx.execute(t->service.edit(club,series.id(),second.id(),owner,new ClubSeriesService.Edit(1L,"PLANNED",first))));
        var changed=tx.execute(t->service.edit(club,series.id(),second.id(),owner,new ClubSeriesService.Edit(2L,"PLANNED",first.plusDays(8))));
        assertEquals(first.plusDays(8).toInstant(),changed.occurrences().get(1).scheduledAt());
        assertEquals(1,changed.occurrences().get(2).revision());
        db.update("UPDATE rides_schema.club_members SET role='ORGANIZER' WHERE club_id=? AND user_id=?",club,member);
        assertThrows(ResponseStatusException.class,()->tx.execute(t->service.create(club,member,new ClubSeriesService.Create(UUID.randomUUID(),ride,first,4))));
        db.update("UPDATE rides_schema.club_members SET status='REMOVED',role='MEMBER' WHERE club_id=? AND user_id=?",club,member);
        assertThrows(ResponseStatusException.class,()->service.list(club,member,null));
        assertEquals(1,db.queryForObject("SELECT count(*) FROM rides_schema.ride_participants WHERE ride_id=?",Integer.class,ride));

        // The former owner's private ride may be erased. The transferred club still owns its calendar.
        db.update("UPDATE rides_schema.club_members SET status='ACCEPTED' WHERE club_id=? AND user_id=?",club,member);
        tx.execute(t -> clubs.moderate(club,owner,member,"transfer"));
        assertTrue(tx.execute(t -> db.queryForObject("SELECT rides_schema.club_ownership_blocks_deletion(?)",Boolean.class,owner)).booleanValue());
        tx.execute(t -> clubs.membership(club,member,"accept-transfer"));
        assertFalse(tx.execute(t -> db.queryForObject("SELECT rides_schema.club_ownership_blocks_deletion(?)",Boolean.class,owner)).booleanValue());
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class))) {
            db.update("DELETE FROM auth_schema.users WHERE id=?",owner);
        } else {
            db.update("UPDATE rides_schema.club_ride_series SET created_by=NULL WHERE created_by=?",owner);
        }
        assertEquals(4,service.list(club,member,null).get(0).occurrences().size());
        assertTrue(db.queryForObject("SELECT created_by IS NULL AND source_ride_id IS NULL AND request_id IS NULL FROM rides_schema.club_ride_series WHERE id=?",
                Boolean.class,series.id()));
        assertEquals("Sunday circuit",tx.execute(t -> service.draft(club,series.id(),second.id(),member,3)).path("title").asText());
    }
}
