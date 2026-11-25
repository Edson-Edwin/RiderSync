package com.ridersync.rides.service;

import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubWelcomeService {
    private final JdbcTemplate db;
    private final ClubService clubs;
    public ClubWelcomeService(JdbcTemplate db,ClubService clubs) { this.db=db; this.clubs=clubs; }
    public record Card(String landmark,String signals,String pace,String overtaking,String separation) {}
    public record Trip(UUID id,String title) {}
    public record Welcome(Card card,List<Trip> rides,boolean canEdit,List<Trip> linkableRides) {}
    public record Pair(UUID riderId,String riderName,UUID buddyId,String buddyName) {}
    public record Buddies(List<Pair> requests,boolean canRequest,boolean canAccept) {}
    public record Meeting(UUID clubId,String clubName,String landmark,String partnerName) {}

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public List<Meeting> meetings(UUID ride,UUID actor) {
        if (actor==null) throw new ResponseStatusException(UNAUTHORIZED);
        return db.query("""
            SELECT c.id,c.name,w.landmark,partner.display_name FROM rides_schema.club_ride_buddies b
            JOIN rides_schema.clubs c ON c.id=b.club_id
            JOIN rides_schema.club_members self ON self.club_id=b.club_id AND self.user_id=? AND self.status='ACCEPTED'
            JOIN rides_schema.club_members partner ON partner.club_id=b.club_id AND partner.status='ACCEPTED'
              AND partner.user_id=CASE WHEN b.rider_id=self.user_id THEN b.buddy_id ELSE b.rider_id END
            JOIN rides_schema.rides r ON r.id=b.ride_id
            LEFT JOIN rides_schema.club_welcome_cards w ON w.club_id=c.id
            WHERE b.ride_id=? AND self.user_id IN (b.rider_id,b.buddy_id) AND b.buddy_id IS NOT NULL
              AND (r.creator_id=self.user_id OR EXISTS (SELECT 1 FROM rides_schema.ride_participants p
                   WHERE p.ride_id=r.id AND p.user_id=self.user_id AND p.status='ACCEPTED'))
              AND (r.creator_id=partner.user_id OR EXISTS (SELECT 1 FROM rides_schema.ride_participants p
                   WHERE p.ride_id=r.id AND p.user_id=partner.user_id AND p.status='ACCEPTED'))
            ORDER BY c.name,c.id
            """,(rs,n)->new Meeting(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4)),actor,ride);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Welcome read(UUID club,UUID actor) {
        clubs.requireMember(club,actor,false);
        return welcome(club,actor);
    }
    private Welcome welcome(UUID club,UUID actor) {
        Card card=db.query("SELECT landmark,signals,pace,overtaking,separation FROM rides_schema.club_welcome_cards WHERE club_id=?",
            (rs,n)->new Card(rs.getString(1),rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5)),club)
            .stream().findFirst().orElse(null);
        var rides=db.query("""
            SELECT r.id,r.title FROM rides_schema.club_departure_rides l JOIN rides_schema.rides r ON r.id=l.ride_id
            WHERE l.club_id=? AND r.status IN ('PLANNED','PUBLISHED','ACTIVE') AND
            (r.creator_id=? OR EXISTS(SELECT 1 FROM rides_schema.ride_participants p
                WHERE p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'))
            ORDER BY r.scheduled_at NULLS LAST,r.id
            """,(rs,n)->new Trip(rs.getObject(1,UUID.class),rs.getString(2)),club,actor,actor);
        boolean manager=db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND user_id=?
                AND status='ACCEPTED' AND role IN ('OWNER','ORGANIZER'))
            """,Boolean.class,club,actor);
        var linkable = manager ? db.query("""
            SELECT r.id,r.title FROM rides_schema.rides r WHERE r.creator_id=? AND r.status IN ('PLANNED','PUBLISHED','ACTIVE')
            AND NOT EXISTS (SELECT 1 FROM rides_schema.club_departure_rides l WHERE l.club_id=? AND l.ride_id=r.id)
            ORDER BY r.scheduled_at NULLS LAST,r.id
            """,(rs,n)->new Trip(rs.getObject(1,UUID.class),rs.getString(2)),actor,club) : List.<Trip>of();
        return new Welcome(card,rides,manager,linkable);
    }
    private String field(String value) {
        if (value==null || value.isBlank() || value.strip().length()>400)
            throw new ResponseStatusException(BAD_REQUEST,"Complete each welcome field using 1–400 characters.");
        return value.strip();
    }
    @Transactional
    public Welcome save(UUID club,UUID actor,Card input) {
        clubs.requireOrganizer(club,actor,true);
        if(input==null) throw new ResponseStatusException(BAD_REQUEST);
        db.update("""
            INSERT INTO rides_schema.club_welcome_cards VALUES(?,?,?,?,?,?)
            ON CONFLICT(club_id) DO UPDATE SET landmark=excluded.landmark,signals=excluded.signals,pace=excluded.pace,
                overtaking=excluded.overtaking,separation=excluded.separation
            """,club,field(input.landmark()),field(input.signals()),field(input.pace()),field(input.overtaking()),field(input.separation()));
        return welcome(club,actor);
    }
    @Transactional
    public Welcome link(UUID club,UUID actor,UUID ride) {
        clubs.requireOrganizer(club,actor,true);
        if (db.queryForList("""
            SELECT id FROM rides_schema.rides WHERE id=? AND creator_id=? AND status IN ('PLANNED','PUBLISHED','ACTIVE') FOR UPDATE
            """,UUID.class,ride,actor).isEmpty()) throw new ResponseStatusException(FORBIDDEN,"Choose a current ride you lead.");
        db.update("INSERT INTO rides_schema.club_ride_links(club_id,ride_id) VALUES(?,?) ON CONFLICT DO NOTHING",club,ride);
        return welcome(club,actor);
    }

    private void rideAccess(UUID club,UUID ride,UUID actor,boolean write) {
        clubs.requireMember(club,actor,write);
        if (write) db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,ride);
        var found=db.queryForList("""
            SELECT r.id FROM rides_schema.rides r JOIN rides_schema.club_departure_rides l ON l.ride_id=r.id
            WHERE l.club_id=? AND r.id=? AND r.status IN ('PLANNED','PUBLISHED','ACTIVE') AND
            (r.creator_id=? OR EXISTS(SELECT 1 FROM rides_schema.ride_participants p
                WHERE p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'))
            """,UUID.class,club,ride,actor,actor);
        if(found.isEmpty()) throw new ResponseStatusException(FORBIDDEN,"Join this club ride to arrange a buddy.");
    }
    private Buddies pairs(UUID club,UUID ride,UUID actor) {
        var requests=db.query("""
            SELECT b.rider_id,r.display_name,b.buddy_id,p.display_name FROM rides_schema.club_ride_buddies b
            JOIN rides_schema.club_members r ON r.club_id=b.club_id AND r.user_id=b.rider_id AND r.status='ACCEPTED'
            LEFT JOIN rides_schema.club_members p ON p.club_id=b.club_id AND p.user_id=b.buddy_id AND p.status='ACCEPTED'
            WHERE b.club_id=? AND b.ride_id=? AND (b.buddy_id IS NULL OR b.rider_id=? OR b.buddy_id=?)
            ORDER BY lower(r.display_name),b.rider_id
            """,(rs,n)->new Pair(rs.getObject(1,UUID.class),rs.getString(2),rs.getObject(3,UUID.class),rs.getString(4)),
            club,ride,actor,actor);
        boolean free=requests.stream().noneMatch(p->actor.equals(p.riderId()) || actor.equals(p.buddyId()));
        return new Buddies(requests,free,free);
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Buddies list(UUID club,UUID ride,UUID actor) {
        rideAccess(club,ride,actor,false);
        return pairs(club,ride,actor);
    }
    @Transactional
    public Buddies request(UUID club,UUID ride,UUID actor) {
        rideAccess(club,ride,actor,true);
        var state=pairs(club,ride,actor);
        if(state.requests().stream().anyMatch(p->actor.equals(p.buddyId())))
            throw new ResponseStatusException(CONFLICT,"Release your buddy assignment first.");
        db.update("INSERT INTO rides_schema.club_ride_buddies(club_id,ride_id,rider_id) VALUES(?,?,?) ON CONFLICT DO NOTHING",club,ride,actor);
        return pairs(club,ride,actor);
    }
    @Transactional
    public Buddies accept(UUID club,UUID ride,UUID actor,UUID rider) {
        rideAccess(club,ride,actor,true);
        var state=pairs(club,ride,actor);
        if(state.requests().stream().anyMatch(p->rider.equals(p.riderId()) && actor.equals(p.buddyId()))) return state;
        if(!state.canAccept() || actor.equals(rider)) throw new ResponseStatusException(CONFLICT,"You already have a request or assignment.");
        if(db.update("""
            UPDATE rides_schema.club_ride_buddies SET buddy_id=? WHERE club_id=? AND ride_id=? AND rider_id=? AND buddy_id IS NULL
            """,actor,club,ride,rider)!=1) throw new ResponseStatusException(CONFLICT,"This request is no longer available.");
        return pairs(club,ride,actor);
    }
    @Transactional
    public Buddies cancel(UUID club,UUID ride,UUID actor) {
        rideAccess(club,ride,actor,true);
        db.update("DELETE FROM rides_schema.club_ride_buddies WHERE club_id=? AND ride_id=? AND rider_id=?",club,ride,actor);
        db.update("UPDATE rides_schema.club_ride_buddies SET buddy_id=NULL WHERE club_id=? AND ride_id=? AND buddy_id=?",club,ride,actor);
        return pairs(club,ride,actor);
    }
}
