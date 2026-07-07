package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.ridersync.rides.client.EventTripSources;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class EventTripService {
    private final JdbcTemplate db;
    private final EventTripSources sources;
    private final TransactionTemplate tx;
    public EventTripService(JdbcTemplate db,EventTripSources sources,PlatformTransactionManager manager) {
        this.db=db; this.sources=sources; this.tx=new TransactionTemplate(manager);
    }
    public record Plan(UUID eventId,long revision,boolean saved,Instant updatedAt,ObjectNode event,ObjectNode ride,
                       ObjectNode rental,List<TripSchedule.Check> checks) {}
    private record Links(long revision,boolean saved,UUID ride,UUID booking,Instant updatedAt,TripFingerprints baseline) {}
    private static final Links EMPTY=new Links(0,false,null,null,null,TripFingerprints.EMPTY);

    public record Entry(UUID eventId,Instant updatedAt) {}
    public record Directory(List<Entry> trips,boolean hasMore) {}

    public Directory list(UUID user,int page) {
        requireAccount(user,false);
        if(page<0 || page>100000) throw new ResponseStatusException(BAD_REQUEST,"Invalid itinerary page.");
        var rows=db.query("""
                SELECT event_id,updated_at FROM rides_schema.event_trip_plans WHERE user_id=? AND saved
                ORDER BY updated_at DESC,event_id LIMIT 11 OFFSET ?
                """,(rs,n)->new Entry(rs.getObject(1,UUID.class),rs.getTimestamp(2).toInstant()),user,(long)page*10);
        return new Directory(rows.subList(0,Math.min(10,rows.size())),rows.size()>10);
    }

    public Plan get(UUID eventId,UUID user,String authorization) {
        requireAccount(user,false);
        var links=stored(eventId,user);
        var event=sources.event(eventId,authorization).leg();
        if(links.revision()==0) requireAvailable(event);
        var rental=links.booking()==null?null:sources.rental(links.booking(),user,authorization);
        return plan(user,eventId,links,event,ride(links.ride(),user,false),rental);
    }

    public Plan save(UUID eventId,UUID user,String authorization,Long expected,UUID rideId,UUID bookingId) {
        requireAccount(user,false);
        var prior=stored(eventId,user);
        requireRevision(expected,prior);
        boolean addingRide=rideId!=null && !rideId.equals(prior.ride());
        boolean addingBooking=bookingId!=null && !bookingId.equals(prior.booking());
        // The remote calls are read-only and take place outside DB transactions.
        var event=sources.event(eventId,authorization).leg();
        if(!prior.saved() || addingRide || addingBooking) requireAvailable(event);
        var rental=bookingId==null?null:sources.rental(bookingId,user,authorization);
        if(addingBooking) requireAvailable(rental);
        return tx.execute(t->{
            requireAccount(user,true);
            requireRevision(expected,stored(eventId,user));
            var ride=ride(rideId,user,addingRide);
            if(addingRide) requireAvailable(ride);
            var baseline=prior.baseline().observe(user,event,ride,rental);
            var links=write(eventId,user,expected,true,rideId,bookingId,baseline);
            return plan(user,eventId,links,event,ride,rental);
        });
    }

    public Plan discard(UUID eventId,UUID user,String authorization,Long expected) {
        var links=tx.execute(t->{
            requireAccount(user,true);
            var current=stored(eventId,user);
            requireRevision(expected,current);
            return current.saved()?write(eventId,user,expected,false,null,null,TripFingerprints.EMPTY):current;
        });
        // Source availability never prevents discarding a saved itinerary.
        return plan(user,eventId,links,sources.event(eventId,authorization).leg(),null,null);
    }

    private Links stored(UUID event,UUID user) {
        return db.query("SELECT revision,saved,ride_id,booking_id,updated_at,event_fingerprint,ride_fingerprint,rental_fingerprint FROM rides_schema.event_trip_plans WHERE user_id=? AND event_id=?",
                (rs,n)->links(rs),user,event).stream().findFirst().orElse(EMPTY);
    }
    private Links write(UUID event,UUID user,long expected,boolean saved,UUID ride,UUID booking,TripFingerprints baseline) {
        var rows=db.query("""
                INSERT INTO rides_schema.event_trip_plans(user_id,event_id,revision,saved,ride_id,booking_id,event_fingerprint,ride_fingerprint,rental_fingerprint)
                VALUES(?,?,1,?,?,?,?,?,?) ON CONFLICT(user_id,event_id) DO UPDATE SET revision=event_trip_plans.revision+1,
                  saved=EXCLUDED.saved,ride_id=EXCLUDED.ride_id,booking_id=EXCLUDED.booking_id,updated_at=clock_timestamp(),
                  event_fingerprint=EXCLUDED.event_fingerprint,ride_fingerprint=EXCLUDED.ride_fingerprint,rental_fingerprint=EXCLUDED.rental_fingerprint
                WHERE event_trip_plans.revision=?
                RETURNING revision,saved,ride_id,booking_id,updated_at,event_fingerprint,ride_fingerprint,rental_fingerprint
                """,(rs,n)->links(rs),user,event,saved,ride,booking,baseline.event(),baseline.ride(),baseline.rental(),expected);
        if(rows.isEmpty()) throw stale();
        return rows.get(0);
    }
    private static Links links(ResultSet rs) throws SQLException {
        return new Links(rs.getLong("revision"),rs.getBoolean("saved"),rs.getObject("ride_id",UUID.class),
                rs.getObject("booking_id",UUID.class),rs.getTimestamp("updated_at").toInstant(),
                new TripFingerprints(rs.getBytes("event_fingerprint"),rs.getBytes("ride_fingerprint"),rs.getBytes("rental_fingerprint")));
    }

    private ObjectNode ride(UUID rideId,UUID user,boolean lock) {
        if(rideId==null)return null;
        String query="""
                SELECT r.title,r.status,r.scheduled_at,r.immediate_departure,r.estimated_return_at,r.updated_at,
                  COALESCE(NULLIF(r.start_location_name,''),(SELECT w.location_name FROM rides_schema.waypoints w
                      WHERE w.ride_id=r.id ORDER BY w.sequence_order LIMIT 1)) AS meeting_point
                FROM rides_schema.rides r WHERE r.id=? AND (r.creator_id=? OR EXISTS (
                  SELECT 1 FROM rides_schema.ride_participants p WHERE p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'))
                """;
        return db.query(query+(lock?" FOR SHARE OF r":""),(rs,n)->{
            var leg=EventTripSources.leg(rideId,"AVAILABLE");
            String departure=timestamp(rs,"scheduled_at");
            leg.put("title",rs.getString("title")); leg.put("status",rs.getString("status"));
            leg.put("scheduled_at",departure); leg.put("departure_mode",departure!=null?"SCHEDULED":rs.getBoolean("immediate_departure")?"IMMEDIATE":null);
            leg.put("estimated_return_at",timestamp(rs,"estimated_return_at")); leg.put("updated_at",timestamp(rs,"updated_at"));
            leg.put("meeting_point",rs.getString("meeting_point"));
            return leg;
        },rideId,user,user).stream().findFirst().orElseGet(()->EventTripSources.leg(rideId,"INACCESSIBLE"));
    }
    private static String timestamp(ResultSet rs,String column) throws SQLException {
        var value=rs.getTimestamp(column);
        return value==null?null:value.toInstant().toString();
    }
    private void requireAccount(UUID user,boolean lock) {
        if(user==null) throw new ResponseStatusException(UNAUTHORIZED);
        if(lock) db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"account-deletion:"+user);
        if(Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class))
                && !Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM auth_schema.users WHERE id=? AND is_active)",Boolean.class,user)))
            throw new ResponseStatusException(UNAUTHORIZED);
    }
    private static Plan plan(UUID user,UUID eventId,Links links,ObjectNode event,ObjectNode ride,ObjectNode rental) {
        var checks=new java.util.ArrayList<>(TripSchedule.review(event,ride,rental));
        if(links.saved()) checks.addAll(links.baseline().changes(links.baseline().observe(user,event,ride,rental)));
        return new Plan(eventId,links.revision(),links.saved(),links.updatedAt(),event,ride,rental,List.copyOf(checks));
    }
    private static void requireRevision(Long expected,Links current) {
        if(expected==null || expected<0) throw new ResponseStatusException(BAD_REQUEST,"Provide the itinerary revision you reviewed.");
        if(expected.longValue()!=current.revision()) throw stale();
    }
    private static ResponseStatusException stale() { return new ResponseStatusException(CONFLICT,"Your itinerary changed. Reload before saving."); }
    private static void requireAvailable(ObjectNode leg) {
        switch(leg.path("availability").asText()) {
            case "AVAILABLE" -> {}
            case "INACCESSIBLE" -> throw new ResponseStatusException(NOT_FOUND,"This trip item is unavailable to this rider.");
            default -> throw new ResponseStatusException(SERVICE_UNAVAILABLE,"A trip service is unavailable. Retry after it reconnects.");
        }
    }
}
