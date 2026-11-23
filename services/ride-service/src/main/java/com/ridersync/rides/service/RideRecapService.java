package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RideRecapService {
    private final JdbcTemplate db;
    public RideRecapService(JdbcTemplate db) { this.db=db; }

    public record Photo(UUID id,String mediaType,byte[] image) {}
    // This is the complete public payload. Never serialize a Ride or a participant as a public recap.
    public record Preview(Double plannedKm,Integer plannedStops,List<Photo> photos) {}
    public record Arrival(UUID userId,boolean reported) {}
    public record State(boolean owner,UUID revision,Preview preview,List<Arrival> arrivals,int approvals,
                        int required,boolean approved,UUID linkToken,List<UUID> myPhotos) {}
    private record Ride(UUID owner,Double km,String provider) {}
    private record Recap(UUID revision,Double km,Integer stops,UUID token) {}
    private static final String MEMBERS="""
            SELECT creator_id AS user_id FROM rides_schema.rides WHERE id=?
            UNION SELECT user_id FROM rides_schema.ride_participants WHERE ride_id=? AND status='ACCEPTED'
            """;
    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND,"This recap is unavailable.");
    }
    private static ResponseStatusException conflict(String reason) {
        return new ResponseStatusException(HttpStatus.CONFLICT,reason);
    }
    private Ride ride(UUID id,UUID actor,boolean lock) {
        if(actor==null) throw missing();
        if(lock && db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,id).isEmpty()) throw missing();
        // Confirm current membership after acquiring the ride lock, including when another writer released it.
        return db.query("""
            SELECT creator_id,total_distance_km,route_provider FROM rides_schema.rides r
            WHERE id=? AND status='COMPLETED' AND (creator_id=? OR EXISTS (
              SELECT FROM rides_schema.ride_participants p WHERE p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'))
            AND rides_schema.bike_choice_account_active(?)
            """,(r,n)->new Ride(r.getObject(1,UUID.class),r.getObject(2,Double.class),r.getString(3)),
            id,actor,actor,actor).stream().findFirst().orElseThrow(RideRecapService::missing);
    }

    private Recap recap(UUID id) {
        return db.query("SELECT revision,planned_km,planned_stops,link_token FROM rides_schema.ride_recaps WHERE ride_id=?",
                (r,n)->new Recap(r.getObject(1,UUID.class),r.getObject(2,Double.class),r.getObject(3,Integer.class),r.getObject(4,UUID.class)),
                id).stream().findFirst().orElse(null);
    }
    private Recap reviewed(UUID id,UUID revision) {
        var recap=recap(id);
        if(recap==null || !recap.revision.equals(revision)) throw conflict("The recap changed. Review it again.");
        return recap;
    }
    private Preview preview(UUID id,Recap recap) {
        var photos=db.query("SELECT id,media_type,image FROM rides_schema.ride_recap_photos WHERE ride_id=? ORDER BY id",
                (r,n)->new Photo(r.getObject(1,UUID.class),r.getString(2),r.getBytes(3)),id);
        return new Preview(recap.km,recap.stops,photos);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public State state(UUID id,UUID actor) {
        Ride ride=ride(id,actor,false); var recap=recap(id);
        var arrivals=db.query("WITH members AS ("+MEMBERS+"""
                ) SELECT m.user_id,a.reported_at IS NOT NULL FROM members m LEFT JOIN rides_schema.ride_arrivals a
                ON a.ride_id=? AND a.user_id=m.user_id ORDER BY m.user_id
                """,(r,n)->new Arrival(r.getObject(1,UUID.class),r.getBoolean(2)),id,id,id);
        boolean owner=ride.owner.equals(actor);
        if(recap==null) return new State(owner,null,null,arrivals,0,arrivals.size(),false,null,List.of());
        var approvals=db.queryForList("SELECT user_id FROM rides_schema.ride_recap_voters WHERE ride_id=? AND approved_revision=?",UUID.class,id,recap.revision);
        var mine=db.queryForList("SELECT id FROM rides_schema.ride_recap_photos WHERE ride_id=? AND user_id=?",UUID.class,id,actor);
        return new State(owner,recap.revision,preview(id,recap),arrivals,approvals.size(),arrivals.size(),
                approvals.contains(actor),owner?recap.token:null,mine);
    }

    @Transactional
    public ObjectNode draftTemplate(UUID id,UUID actor,ObjectMapper json) {
        if(!ride(id,actor,false).owner.equals(actor)) throw missing();
        var draft=ClubSeriesService.template(db,json,id,actor);
        for(var point:draft.path("waypoints")) ((ObjectNode)point).put("id",UUID.randomUUID().toString());
        RideDraftFields.encode(draft);
        return draft;
    }

    @Transactional
    public void arrival(UUID id,UUID actor,boolean reported) {
        ride(id,actor,true);
        if(reported) db.update("INSERT INTO rides_schema.ride_arrivals(ride_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING",id,actor);
        else db.update("DELETE FROM rides_schema.ride_arrivals WHERE ride_id=? AND user_id=?",id,actor);
    }

    @Transactional
    public void prepare(UUID id,UUID actor,boolean includeRoute,UUID revision) {
        Ride ride=ride(id,actor,true);
        if(!actor.equals(ride.owner)) throw missing();
        Recap current=recap(id);
        if(current!=null) reviewed(id,revision);
        else if(revision!=null) throw conflict("Review the current recap first.");
        // Route summary is opt-in and has no coordinates, stop names, addresses, endpoints or personal traces.
        Integer stops=includeRoute?db.queryForObject("SELECT count(*) FROM rides_schema.waypoints WHERE ride_id=?",Integer.class,id):null;
        Double km=includeRoute && ("graphhopper".equals(ride.provider)||"openrouteservice".equals(ride.provider)) &&
                ride.km!=null && Double.isFinite(ride.km) && ride.km>0?ride.km:null;
        if(current!=null && java.util.Objects.equals(km,current.km) && java.util.Objects.equals(stops,current.stops)) return;
        db.update("""
                INSERT INTO rides_schema.ride_recaps(ride_id,planned_km,planned_stops) VALUES(?,?,?)
                ON CONFLICT(ride_id) DO UPDATE SET planned_km=excluded.planned_km,planned_stops=excluded.planned_stops,
                revision=gen_random_uuid(),link_token=NULL
                """,id,km,stops);
        db.update("INSERT INTO rides_schema.ride_recap_voters(ride_id,user_id) SELECT ?,user_id FROM ("+MEMBERS+") m ON CONFLICT DO NOTHING",id,id,id);
    }

    @Transactional
    public void approve(UUID id,UUID actor,UUID revision,boolean allow) {
        ride(id,actor,true);
        var recap=reviewed(id,revision);
        if(allow && recap.stops==null && !Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT FROM rides_schema.ride_recap_photos WHERE ride_id=?)",Boolean.class,id)))
            throw conflict("Add a route summary or a photo before approving.");
        if(db.update("UPDATE rides_schema.ride_recap_voters SET approved_revision=? WHERE ride_id=? AND user_id=?",
                allow?revision:null,id,actor)!=1) throw missing();
        if(!allow) rotate(id);
    }

    private boolean ready(UUID id,UUID revision) {
        return Boolean.TRUE.equals(db.queryForObject("WITH members AS ("+MEMBERS+"""
                ) SELECT NOT EXISTS (
                  SELECT FROM members m FULL JOIN (SELECT user_id,approved_revision FROM rides_schema.ride_recap_voters WHERE ride_id=?) v USING(user_id)
                  WHERE m.user_id IS NULL OR v.user_id IS NULL OR v.approved_revision IS DISTINCT FROM ? OR NOT rides_schema.bike_choice_account_active(m.user_id)
                )
                """,Boolean.class,id,id,id,revision));
    }

    @Transactional
    public void publish(UUID id,UUID actor,UUID revision,boolean allow) {
        if(!ride(id,actor,true).owner.equals(actor)) throw missing();
        reviewed(id,revision);
        if(allow && !ready(id,revision)) throw conflict("Every participant must approve the current preview first.");
        if(allow) db.update("UPDATE rides_schema.ride_recaps SET link_token=coalesce(link_token,gen_random_uuid()) WHERE ride_id=?",id);
        else rotate(id); // Withdraw old approvals and permanently retire this URL.
    }
    private void rotate(UUID id) {
        db.update("UPDATE rides_schema.ride_recaps SET link_token=NULL,revision=gen_random_uuid() WHERE ride_id=?",id);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Preview shared(UUID token) {
        if(token==null) throw missing();
        UUID id=db.query("SELECT ride_id FROM rides_schema.ride_recaps WHERE link_token=?",
                (r,n)->r.getObject(1,UUID.class),token).stream().findFirst().orElseThrow(RideRecapService::missing);
        var recap=recap(id);
        if(recap==null || !ready(id,recap.revision)) throw missing();
        return preview(id,recap);
    }

    @Transactional
    public void putPhoto(UUID id,UUID actor,UUID photo,UUID revision,String encoded) {
        ride(id,actor,true);
        // Authenticate and check the review version before decoding bounded image bytes.
        reviewed(id,revision);
        var image=RecapImage.fromBase64(encoded);
        var existing=db.query("SELECT user_id,image FROM rides_schema.ride_recap_photos WHERE ride_id=? AND id=?",
                (r,n)->actor.equals(r.getObject(1,UUID.class)) && Arrays.equals(image.bytes(),r.getBytes(2)),id,photo);
        if(!existing.isEmpty()) {
            if(!existing.get(0)) throw conflict("This photo reference already exists.");
            return;
        }
        if(db.queryForObject("SELECT count(*) FROM rides_schema.ride_recap_photos WHERE ride_id=?",Integer.class,id)>=4)
            throw conflict("The recap already has four photos.");
        db.update("INSERT INTO rides_schema.ride_recap_photos(ride_id,user_id,id,media_type,image) VALUES(?,?,?,?,?)",
                id,actor,photo,image.contentType(),image.bytes());
        rotate(id);
    }

    @Transactional
    public void removePhoto(UUID id,UUID actor,UUID photo,UUID revision) {
        Ride ride=ride(id,actor,true); reviewed(id,revision);
        if(db.update("DELETE FROM rides_schema.ride_recap_photos WHERE ride_id=? AND id=? AND (user_id=? OR ?)",
                id,photo,actor,ride.owner.equals(actor))>0) rotate(id);
    }
}
