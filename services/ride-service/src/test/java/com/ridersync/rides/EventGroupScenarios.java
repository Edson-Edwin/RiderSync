package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.client.EventTripSources;
import com.ridersync.rides.service.EventRideGroupService;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

public class EventGroupScenarios {
    public static void verify(JdbcTemplate db) {
        var json=new ObjectMapper();
        var event=UUID.randomUUID(); var ride=UUID.randomUUID();
        var leader=UUID.randomUUID(); var host=UUID.randomUUID(); var rider=UUID.randomUUID(); var outside=UUID.randomUUID();
        var organizer=new java.util.concurrent.atomic.AtomicReference<>(host);
        var open=new java.util.concurrent.atomic.AtomicBoolean(true);
        var going=new HashSet<>(List.of(rider));
        var blocked=new HashSet<UUID>();
        var sources=new EventTripSources("http://127.0.0.1","http://127.0.0.1",json) {
            @Override public EventSource event(UUID id,String auth) {
                var data=json.createObjectNode();
                data.put("availability",event.equals(id)&&!blocked.contains(UUID.fromString(auth))?"AVAILABLE":"INACCESSIBLE");
                data.put("status",open.get()?"PUBLISHED":"CANCELLED");
                data.put("rsvp_status",going.contains(UUID.fromString(auth))?"GOING":"WAITLISTED");
                return new EventSource(organizer.get(),data);
            }
        };
        var groups=new EventRideGroupService(db,sources,new DataSourceTransactionManager(db.getDataSource()));
        if(Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class)))
            for(var id:List.of(leader,host,rider,outside))db.update("INSERT INTO auth_schema.users(id,email,hashed_password,is_verified) VALUES(?,?,'unused',true)",id,id+"@example.test");
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status,privacy,description) VALUES(?,?,'Ride to the event','PLANNED','PRIVATE','Private organiser phone')",ride,leader);
        assertThrows(ResponseStatusException.class,()->groups.act(event,ride,outside,outside.toString(),"propose",0L));
        assertThrows(ResponseStatusException.class,()->groups.act(event,ride,host,host.toString(),"approve",0L));
        var proposal=groups.act(event,ride,leader,leader.toString(),"propose",0L);
        assertEquals("PROPOSED",proposal.groups().get(0).state());
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        var listed=groups.act(event,ride,host,host.toString(),"approve",1L);
        assertEquals("LISTED",listed.groups().get(0).state());
        assertTrue(groups.feed(event,outside,outside.toString(),0).groups().isEmpty(),"Waitlisted views do not get listings");
        assertThrows(ResponseStatusException.class,()->groups.act(event,ride,outside,outside.toString(),"request-invite",2L));
        var card=groups.feed(event,rider,rider.toString(),0).groups().get(0);
        assertEquals("LISTED",card.state());
        assertFalse(json.valueToTree(card).has("participants"));
        assertFalse(card.toString().contains("Private organiser phone"));
        assertNull(card.myMembership());
        var pending=groups.act(event,ride,rider,rider.toString(),"request-invite",2L);
        assertEquals("REQUESTED",pending.groups().get(0).myMembership());
        groups.act(event,ride,rider,rider.toString(),"request-invite",2L);
        assertEquals(1,db.queryForObject("SELECT count(*) FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",Integer.class,ride,rider));
        going.clear();
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        going.add(rider);
        organizer.set(outside);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty(),"Previous event organizer's approval cannot transfer");
        assertThrows(ResponseStatusException.class,()->groups.act(event,ride,host,host.toString(),"approve",2L));
        groups.act(event,ride,outside,outside.toString(),"approve",2L);
        db.update("UPDATE rides_schema.rides SET title='Changed ride title' WHERE id=?",ride);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty(),"Editing a listing invalidates both approvals");
        assertEquals("WITHDRAWN",groups.feed(event,leader,leader.toString(),0).groups().get(0).state());
        groups.act(event,ride,leader,leader.toString(),"propose",4L);
        groups.act(event,ride,outside,outside.toString(),"approve",5L);
        groups.act(event,ride,leader,leader.toString(),"withdraw",6L);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        groups.act(event,ride,leader,leader.toString(),"propose",7L);
        groups.act(event,ride,outside,outside.toString(),"approve",8L);
        db.update("UPDATE rides_schema.rides SET creator_id=? WHERE id=?",host,ride);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        organizer.set(host);
        groups.act(event,ride,host,host.toString(),"propose",10L);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty(),"One person holding both roles still approves both steps");
        groups.act(event,ride,host,host.toString(),"approve",11L);
        open.set(false);
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        open.set(true);
        blocked.add(host);
        var ownerListings=groups.ownerListings(ride,host,0);
        assertEquals(List.of(new EventRideGroupService.Listing(event,12)),ownerListings.listings());
        assertThrows(ResponseStatusException.class,()->groups.ownerListings(ride,rider,0));
        assertThrows(ResponseStatusException.class,()->groups.feed(event,host,host.toString(),0));
        assertEquals("LISTED",groups.feed(event,rider,rider.toString(),0).groups().get(0).state());
        assertThrows(ResponseStatusException.class,()->groups.act(event,ride,host,host.toString(),"withdraw",11L));
        groups.act(event,ride,host,host.toString(),"withdraw",12L);
        assertTrue(groups.ownerListings(ride,host,0).listings().isEmpty());
        assertTrue(groups.feed(event,rider,rider.toString(),0).groups().isEmpty());
        assertEquals("REQUESTED",db.queryForObject("SELECT status FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",String.class,ride,rider));
    }
}
