package com.ridersync.rides.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubRouteLibraryService {
    public enum Kind {
        ENTRANCE("Meeting entrance"), FUEL("Fuel"), REGROUP("Regroup"), ADVICE("Local advice");
        final String label;
        Kind(String label) { this.label=label; }
    }
    public record Note(Kind kind,String text,LocalDate lastRidden) {}
    public record Save(String name,UUID sourceRideId,List<Note> notes,Long expectedRevision) {}
    public record Route(UUID id,String name,List<Note> notes,long revision) {}
    private record Stored(Route route,ObjectNode template,UUID sourceRideId) {}
    private final ClubService clubs;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Clock clock;

    public ClubRouteLibraryService(ClubService clubs,JdbcTemplate db,ObjectMapper json,Clock clock) {
        this.clubs=clubs; this.db=db; this.json=json; this.clock=clock;
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public List<Route> list(UUID club,UUID actor) {
        clubs.requireMember(club,actor,false);
        return db.query("""
                SELECT id,name,notes::text,revision FROM rides_schema.club_routes WHERE club_id=? ORDER BY lower(name),id
                """,(rs,n)->new Route(rs.getObject(1,UUID.class),rs.getString(2),notes(rs.getString(3)),rs.getLong(4)),club);
    }

    @Transactional
    public Route save(UUID club,UUID actor,UUID id,Save input) {
        clubs.requireDuty(club,actor,ClubService.Duty.ROUTES,true);
        if (input==null || input.expectedRevision()==null || input.expectedRevision()<0 || input.name()==null ||
            input.name().isBlank() || input.name().length()>120 || input.notes()==null || input.notes().size()>16)
            throw bad("Provide a name, the reviewed revision and up to sixteen dated route notes.");
        LocalDate today=LocalDate.now(clock.withZone(ZoneId.of("Asia/Kolkata")));
        var clean = input.notes().stream().map(note->{
            if (note==null || note.kind()==null || note.text()==null || note.text().isBlank() || note.text().length()>400
                    || note.lastRidden()==null || note.lastRidden().isAfter(today)) throw bad("Give each note a description and a last-ridden date through today.");
            return new Note(note.kind(),note.text().strip(),note.lastRidden());
        }).toList();
        if (clean.stream().noneMatch(n->n.kind()==Kind.ENTRANCE)) throw bad("Include the meeting entrance and when it was last ridden.");
        var existing=stored(club,id);
        String name=input.name().strip();
        if (existing.isEmpty()) {
            if (input.expectedRevision()!=0 || input.sourceRideId()==null) throw conflict();
            var template=ClubSeriesService.template(db,json,input.sourceRideId(),actor);
            if (template.path("waypoints").size()<2) throw bad("Choose a ride with at least two named stops.");
            db.update("""
                    INSERT INTO rides_schema.club_routes(club_id,id,name,template,notes,source_ride_id) VALUES(?,?,?,?::jsonb,?::jsonb,?)
                    """,club,id,name,RideDraftFields.encode(template),encodeNotes(clean),input.sourceRideId());
            return new Route(id,name,clean,1);
        }
        var saved=existing.getFirst();
        var prior=saved.route();
        boolean same=prior.name().equals(name) && prior.notes().equals(clean);
        if (input.expectedRevision()==0) {
            if (prior.revision()==1 && same && input.sourceRideId()!=null && input.sourceRideId().equals(saved.sourceRideId())) return prior;
            throw conflict();
        }
        if (input.sourceRideId()!=null) throw bad("The saved route keeps its original itinerary. Save another route to use different waypoints.");
        if (same && (input.expectedRevision()==prior.revision() || input.expectedRevision()==prior.revision()-1)) return prior;
        if (input.expectedRevision()!=prior.revision()) throw conflict();
        db.update("UPDATE rides_schema.club_routes SET name=?,notes=?::jsonb,revision=revision+1 WHERE club_id=? AND id=?",
                  name,encodeNotes(clean),club,id);
        return new Route(id,name,clean,prior.revision()+1);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public ObjectNode draft(UUID club,UUID actor,UUID id,long expectedRevision) {
        clubs.requireDuty(club,actor,ClubService.Duty.ROUTES,false);
        var stored=stored(club,id).stream().findFirst().orElseThrow(()->new ResponseStatusException(NOT_FOUND,"Club route unavailable."));
        if (stored.route().revision()!=expectedRevision) throw conflict();
        ObjectNode copy=stored.template();
        copy.put("title",stored.route().name());
        copy.put("description",stored.route().notes().stream()
                .map(n->n.kind().label+" · "+n.text()+" (last ridden "+n.lastRidden()+")").collect(Collectors.joining("\n")));
        copy.put("departure_date","");
        copy.put("departure_time","");
        for (var point:copy.path("waypoints")) ((ObjectNode)point).put("id",UUID.randomUUID().toString());
        RideDraftFields.encode(copy);
        return copy;
    }

    private List<Stored> stored(UUID club,UUID id) {
        return db.query("SELECT name,notes::text,revision,template::text,source_ride_id FROM rides_schema.club_routes WHERE club_id=? AND id=?",
            (rs,n)->new Stored(new Route(id,rs.getString(1),notes(rs.getString(2)),rs.getLong(3)),object(rs.getString(4)),rs.getObject(5,UUID.class)),club,id);
    }
    private ObjectNode object(String value) {
        try { return (ObjectNode)json.readTree(value); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Invalid saved route",e); }
    }
    private String encodeNotes(List<Note> notes) {
        try { return json.writeValueAsString(notes); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Unable to serialize saved notes",e); }
    }
    private List<Note> notes(String value) {
        try { return List.of(json.readValue(value,Note[].class)); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Invalid saved route notes",e); }
    }
    private static ResponseStatusException bad(String reason) {return new ResponseStatusException(BAD_REQUEST,reason);}
    private static ResponseStatusException conflict() {return new ResponseStatusException(CONFLICT,"This route changed or no longer exists. Refresh the library.");}
}
