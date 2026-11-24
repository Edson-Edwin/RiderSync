package com.ridersync.rides.service;

import com.ridersync.rides.client.EventTripSources;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class EventRideGroupService {
    private static final int PAGE_SIZE=40;
    private final JdbcTemplate db;
    private final EventTripSources sources;
    private final TransactionTemplate transactions;
    public EventRideGroupService(JdbcTemplate db, EventTripSources sources, PlatformTransactionManager manager) {
        this.db=db;
        this.sources=sources;
        this.transactions=new TransactionTemplate(manager);
    }

    public record Group(UUID rideId,String title,String privacy,Instant scheduledAt,String state,long revision,
                        boolean canLead,String myMembership) {}
    public record Feed(boolean organizer,boolean attending,List<Group> groups,int page,boolean hasMore) {}
    public record Listing(UUID eventId,long revision) {}
    public record OwnerListings(List<Listing> listings,boolean hasMore) {}
    private record Audience(UUID creator,boolean organizer,boolean attending,boolean open) {}
    private record Ride(UUID owner,String privacy,String status) {}
    private record Approval(long revision,UUID leader,UUID organizer) {}
    private Audience audience(UUID event, UUID actor, String authorization) {
        if(actor==null) throw new ResponseStatusException(UNAUTHORIZED,"Sign in to use event ride groups.");
        var source=sources.event(event,authorization);
        var leg=source.leg();
        String availability=leg.path("availability").asText();
        if ("UNAVAILABLE".equals(availability)) throw new ResponseStatusException(SERVICE_UNAVAILABLE,"Event access could not be verified.");
        if (!"AVAILABLE".equals(availability) || source.creatorId()==null)
            throw new ResponseStatusException(NOT_FOUND,"Event unavailable.");
        return new Audience(source.creatorId(),actor.equals(source.creatorId()),
                "GOING".equals(leg.path("rsvp_status").asText()),Set.of("PUBLISHED","ONGOING").contains(leg.path("status").asText()));
    }

    public Feed feed(UUID event,UUID actor,String authorization,int page) {
        if(page<0 || page>100000) throw new ResponseStatusException(BAD_REQUEST,"Invalid ride group page.");
        var audience=audience(event,actor,authorization);
        return read(event,actor,audience,page);
    }

    public OwnerListings ownerListings(UUID ride,UUID actor,int page) {
        if(actor==null) throw new ResponseStatusException(UNAUTHORIZED);
        if(page<0 || page>100000) throw new ResponseStatusException(BAD_REQUEST,"Invalid listing page.");
        // Hold ownership stable until the consent records have been read.
        return transactions.execute(tx->{
            if(!lockOwnedRide(ride,actor)) throw unavailable();
            var rows=db.query("""
                    SELECT event_id,revision FROM rides_schema.event_ride_groups
                    WHERE ride_id=? AND leader_approval=? ORDER BY updated_at DESC,event_id LIMIT ? OFFSET ?
                    """,(rs,n)->new Listing(rs.getObject(1,UUID.class),rs.getLong(2)),
                    ride,actor,PAGE_SIZE+1,(long)page*PAGE_SIZE);
            return new OwnerListings(rows.subList(0,Math.min(rows.size(),PAGE_SIZE)),rows.size()>PAGE_SIZE);
        });
    }

    private boolean lockOwnedRide(UUID ride,UUID owner) {
        return !db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? AND creator_id=? FOR UPDATE",
                UUID.class,ride,owner).isEmpty();
    }

    private Feed read(UUID event,UUID actor,Audience audience,int page) {
        if(!audience.open()) return new Feed(audience.organizer(),audience.attending(),List.of(),page,false);
        var rows=db.query("""
            SELECT r.id,r.title,r.privacy,r.scheduled_at,r.creator_id=? AS can_lead,x.revision,m.status,
                CASE WHEN x.leader_approval IS DISTINCT FROM r.creator_id THEN 'WITHDRAWN'
                     WHEN x.organizer_approval=? THEN 'LISTED' ELSE 'PROPOSED' END AS state
            FROM rides_schema.event_ride_groups x JOIN rides_schema.rides r ON r.id=x.ride_id
            LEFT JOIN rides_schema.ride_participants m ON m.ride_id=r.id AND m.user_id=?
            WHERE x.event_id=? AND r.status IN ('PLANNED','PUBLISHED') AND (
                r.creator_id=? OR (x.leader_approval=r.creator_id AND (? OR (? AND x.organizer_approval=?))))
            ORDER BY x.updated_at DESC,r.id LIMIT ? OFFSET ?
            """,(rs,n)->{
                var departure=rs.getTimestamp("scheduled_at");
                return new Group(rs.getObject("id",UUID.class),rs.getString("title"),rs.getString("privacy"),
                        departure==null?null:departure.toInstant(),rs.getString("state"),rs.getLong("revision"),
                        rs.getBoolean("can_lead"),rs.getString("status"));
            },actor,audience.creator(),actor,event,actor,audience.organizer(),audience.attending(),audience.creator(),PAGE_SIZE+1,(long)page*PAGE_SIZE);
        return new Feed(audience.organizer(),audience.attending(),rows.subList(0,Math.min(rows.size(),PAGE_SIZE)),page,rows.size()>PAGE_SIZE);
    }

    public Feed act(UUID event,UUID rideId,UUID actor,String authorization,String action,Long expected) {
        if(expected==null || expected<0 || !Set.of("propose","approve","withdraw","request-invite").contains(action))
            throw new ResponseStatusException(BAD_REQUEST,"Choose a valid action and reviewed listing revision.");
        if ("withdraw".equals(action) && actor!=null && withdrawAsOwner(event,rideId,actor,expected)) {
            // Consent is already revoked. Even a private/deleted event or source outage
            // must not prevent the ride owner from stopping the listing.
            try {return feed(event,actor,authorization,0);}
            catch (ResponseStatusException ex) {
                if(ex.getStatusCode().equals(NOT_FOUND) || ex.getStatusCode().equals(SERVICE_UNAVAILABLE))
                    return new Feed(false,false,List.of(),0,false);
                throw ex;
            }
        }
        var audience=audience(event,actor,authorization);
        if(!audience.open() && !"withdraw".equals(action)) throw new ResponseStatusException(CONFLICT,"This event is no longer listing ride groups.");
        return transactions.execute(tx->{
            // Serialize with ride ownership transfer, privacy changes and ordinary ride admission.
            var rides=db.query("SELECT creator_id,privacy,status FROM rides_schema.rides WHERE id=? FOR UPDATE",
                    (rs,i)->new Ride(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3)),rideId);
            if(rides.isEmpty()) throw unavailable();
            var ride=rides.get(0);
            var approval=approval(event,rideId).orElse(new Approval(0,null,null));
            boolean leads=actor.equals(ride.owner());
            boolean proposed=ride.owner()!=null && ride.owner().equals(approval.leader());
            boolean listed=proposed && audience.creator().equals(approval.organizer());
            boolean allowed = switch (action) {
                case "propose" -> leads;
                case "approve" -> audience.organizer() && proposed;
                case "withdraw" -> leads || (audience.organizer() && proposed);
                case "request-invite" -> listed && audience.attending() && "PRIVATE".equals(ride.privacy());
                default -> false;
            };
            if (!allowed) throw unavailable();
            if(!Set.of("PLANNED","PUBLISHED").contains(ride.status()) && !"withdraw".equals(action))
                throw new ResponseStatusException(CONFLICT,"The ride is no longer accepting new riders.");
            if(approval.revision()!=expected) throw new ResponseStatusException(CONFLICT,"The listing changed. Review the current version.");
            switch(action) {
                case "propose" -> {
                    if(!proposed) db.update("""
                        INSERT INTO rides_schema.event_ride_groups(event_id,ride_id,revision,leader_approval) VALUES(?,?,1,?)
                        ON CONFLICT(event_id,ride_id) DO UPDATE SET leader_approval=excluded.leader_approval,organizer_approval=NULL,
                            revision=rides_schema.event_ride_groups.revision+1,updated_at=clock_timestamp()
                        """,event,rideId,actor);
                }
                case "approve" -> {
                    if(!listed) db.update("UPDATE rides_schema.event_ride_groups SET organizer_approval=?,revision=revision+1,updated_at=clock_timestamp() WHERE event_id=? AND ride_id=?",
                            actor,event,rideId);
                }
                case "withdraw" -> {
                    if(proposed) clearApprovals(event,rideId);
                }
                case "request-invite" -> requestPrivateSeat(rideId,actor);
            }
            return read(event,actor,audience,0);
        });
    }

    private boolean withdrawAsOwner(UUID event,UUID ride,UUID actor,long expected) {
        return Boolean.TRUE.equals(transactions.execute(tx->{
            if(!lockOwnedRide(ride,actor)) return false;
            var row=approval(event,ride).orElseThrow(EventRideGroupService::unavailable);
            if(row.revision()!=expected) throw new ResponseStatusException(CONFLICT,"The listing changed. Review the current version.");
            if(actor.equals(row.leader())) clearApprovals(event,ride);
            return true;
        }));
    }

    private Optional<Approval> approval(UUID event,UUID ride) {
        return db.query("SELECT revision,leader_approval,organizer_approval FROM rides_schema.event_ride_groups WHERE event_id=? AND ride_id=?",
                (rs,n)->new Approval(rs.getLong(1),rs.getObject(2,UUID.class),rs.getObject(3,UUID.class)),event,ride)
                .stream().findFirst();
    }

    private void clearApprovals(UUID event,UUID ride) {
        db.update("UPDATE rides_schema.event_ride_groups SET leader_approval=NULL,organizer_approval=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE event_id=? AND ride_id=?",event,ride);
    }

    private void requestPrivateSeat(UUID ride,UUID actor) {
        var statuses=db.queryForList("SELECT status FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",String.class,ride,actor);
        if(statuses.isEmpty()) {
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status) VALUES(?,?,'RIDER','REQUESTED')",ride,actor);
        } else if(!Set.of("ACCEPTED","REQUESTED","INVITED","WAITLISTED").contains(statuses.get(0))) {
            throw new ResponseStatusException(CONFLICT,"Ask the ride leader for a new invitation.");
        }
    }

    private static ResponseStatusException unavailable() { return new ResponseStatusException(NOT_FOUND,"Ride group unavailable."); }
}
