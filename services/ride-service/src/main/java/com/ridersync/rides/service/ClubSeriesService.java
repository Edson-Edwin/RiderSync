package com.ridersync.rides.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubSeriesService {
    private static final ZoneId CLUB_ZONE = ZoneId.of("Asia/Kolkata");
    private final ClubService clubs;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Clock clock;

    public ClubSeriesService(ClubService clubs, JdbcTemplate db, ObjectMapper json, Clock clock) {
        this.clubs = clubs;
        this.db = db;
        this.json = json;
        this.clock = clock;
    }

    public record Create(UUID requestId, UUID sourceRideId, OffsetDateTime firstDeparture, Integer weeks) {}
    public record Edit(Long expectedRevision, String status, OffsetDateTime scheduledAt) {}
    public record Occurrence(UUID id, int number, Instant scheduledAt, String status, long revision) {}
    public record Series(UUID id, String title, List<Occurrence> occurrences) {}
    private record Existing(UUID series, UUID source, Instant first, int weeks) {}

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public List<Series> list(UUID club, UUID actor, UUID before) {
        clubs.requireMember(club,actor,false);
        return rows(club,null,before);
    }

    private List<Series> rows(UUID club, UUID seriesId, UUID before) {
        // Page series first so the last series in a page always includes every occurrence.
        return db.query("""
            WITH page AS (
                SELECT id, template->>'title' AS title, created_at FROM rides_schema.club_ride_series s
                WHERE club_id=? AND (CAST(? AS uuid) IS NULL OR id=?)
                  AND (CAST(? AS uuid) IS NULL OR (created_at,id)<(
                    SELECT created_at,id FROM rides_schema.club_ride_series WHERE club_id=? AND id=?))
                ORDER BY created_at DESC,id DESC LIMIT 30
            )
            SELECT p.id,p.title,o.id,o.number,o.scheduled_at,o.status,o.revision
            FROM page p JOIN rides_schema.club_ride_occurrences o ON o.series_id=p.id
            ORDER BY p.created_at DESC,p.id DESC,o.number
            """, rs -> {
                Map<UUID,Series> result=new LinkedHashMap<>();
                while (rs.next()) {
                    UUID id=rs.getObject(1,UUID.class);
                    if (!result.containsKey(id)) result.put(id,new Series(id,rs.getString(2),new ArrayList<>()));
                    result.get(id).occurrences().add(new Occurrence(rs.getObject(3,UUID.class),rs.getInt(4),
                            rs.getTimestamp(5).toInstant(),rs.getString(6),rs.getLong(7)));
                }
                return List.copyOf(result.values());
            },club,seriesId,seriesId,before,club,before);
    }

    @Transactional
    public Series create(UUID club, UUID actor, Create input) {
        clubs.requireOrganizer(club,actor,true);
        if (input==null || input.requestId()==null || input.sourceRideId()==null || input.firstDeparture()==null
                || input.weeks()==null || input.weeks()<1 || input.weeks()>12)
            throw new ResponseStatusException(BAD_REQUEST,"Choose an owned ride, a first departure and one to twelve weeks.");
        Instant first = input.firstDeparture().toInstant().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        var existing = db.query("""
                SELECT id,source_ride_id,first_departure,weeks FROM rides_schema.club_ride_series
                WHERE club_id=? AND created_by=? AND request_id=?
                """,(rs,n)->new Existing(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),
                rs.getTimestamp(3).toInstant(),rs.getInt(4)),club,actor,input.requestId());
        if (!existing.isEmpty()) {
            var prior=existing.get(0);
            if (!prior.source().equals(input.sourceRideId()) || !prior.first().equals(first) || prior.weeks()!=input.weeks())
                throw new ResponseStatusException(CONFLICT,"This request already created a different series.");
            return rows(club,prior.series(),null).get(0);
        }
        requireFuture(first);
        var template=template(db,json,input.sourceRideId(),actor);
        UUID id=db.queryForObject("""
                INSERT INTO rides_schema.club_ride_series(club_id,created_by,request_id,source_ride_id,first_departure,weeks,template)
                VALUES(?,?,?,?,?,?,?::jsonb) RETURNING id
                """,UUID.class,club,actor,input.requestId(),input.sourceRideId(),java.sql.Timestamp.from(first),input.weeks(),
                RideDraftFields.encode(template));
        for (int week=0;week<input.weeks();week++) {
            Instant departure=first.atZone(CLUB_ZONE).plusWeeks(week).toInstant();
            db.update("INSERT INTO rides_schema.club_ride_occurrences(series_id,number,scheduled_at) VALUES(?,?,?)",
                    id,week+1,java.sql.Timestamp.from(departure));
        }
        activity(club,actor,"SERIES_CREATED","A weekly ride series was added to the club calendar.");
        return rows(club,id,null).get(0);
    }

    static ObjectNode template(JdbcTemplate db, ObjectMapper json, UUID source,UUID actor) {
        // Only reusable fields are copied. The route is an explicit organizer-owned snapshot.
        var templates=db.query("""
                SELECT jsonb_build_object('title',r.title,'privacy','PRIVATE','send_invites',false,'departure_mode','SCHEDULED',
                  'vehicle_profile',COALESCE(r.vehicle_profile,'motorcycle'),'description','','image_url','','step',1,
                  'cover_upload_pending',false,'briefing',jsonb_strip_nulls(jsonb_build_object(
                    'experience_level',r.experience_level,'pace_policy',r.pace_policy,'terrain',r.terrain,
                    'pillion_policy',r.pillion_policy,'approval_policy',r.approval_policy,'participant_cap',r.participant_cap)),
                  'waypoints',COALESCE((SELECT jsonb_agg(jsonb_build_object('name',w.location_name,'latitude',w.latitude,
                    'longitude',w.longitude,'stop_plan',CASE WHEN w.stop_kind IS NULL AND w.dwell_minutes IS NULL THEN NULL
                    ELSE jsonb_strip_nulls(jsonb_build_object('kind',w.stop_kind,'dwell_minutes',w.dwell_minutes)) END)
                    ORDER BY w.sequence_order,w.id) FROM rides_schema.waypoints w WHERE w.ride_id=r.id),'[]'::jsonb))::text
                FROM rides_schema.rides r WHERE r.id=? AND r.creator_id=? FOR SHARE OF r
                """,(rs,n)->readObject(json,rs.getString(1)),source,actor);
        if (templates.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"Choose a ride that you own.");
        return templates.get(0);
    }

    @Transactional
    public Series edit(UUID club, UUID series, UUID occurrence, UUID actor, Edit input) {
        clubs.requireOrganizer(club,actor,true);
        if (input==null || input.expectedRevision()==null || !("PLANNED".equals(input.status()) || "SKIPPED".equals(input.status())))
            throw new ResponseStatusException(BAD_REQUEST,"Choose a status and the calendar revision you reviewed.");
        var day=occurrence(club,series,occurrence,input.expectedRevision());
        Instant next=input.scheduledAt()==null?day.scheduledAt():input.scheduledAt().toInstant().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        if (next.equals(day.scheduledAt()) && day.status().equals(input.status())) return rows(club,series,null).get(0);
        if ("PLANNED".equals(input.status()) || !next.equals(day.scheduledAt())) requireFuture(next);
        db.update("UPDATE rides_schema.club_ride_occurrences SET scheduled_at=?,status=?,revision=revision+1 WHERE id=?",
                java.sql.Timestamp.from(next),input.status(),occurrence);
        activity(club,actor,"SERIES_CHANGED","Club ride occurrence "+day.number()+("SKIPPED".equals(input.status())?" was skipped.":" was rescheduled."));
        return rows(club,series,null).get(0);
    }

    @Transactional
    public ObjectNode draft(UUID club, UUID series, UUID occurrence, UUID actor, long expected) {
        clubs.requireOrganizer(club,actor,true);
        var day=occurrence(club,series,occurrence,expected);
        if (!"PLANNED".equals(day.status()) || !day.scheduledAt().isAfter(clock.instant()))
            throw new ResponseStatusException(CONFLICT,"Choose a future occurrence that is still planned.");
        ObjectNode draft=db.queryForObject("SELECT template::text FROM rides_schema.club_ride_series WHERE id=? AND club_id=?",
                (rs,n)->readObject(json,rs.getString(1)),series,club);
        var local=day.scheduledAt().atZone(CLUB_ZONE);
        draft.put("departure_date",local.toLocalDate().toString());
        draft.put("departure_time",local.format(DateTimeFormatter.ofPattern("HH:mm")));
        draft.put("scheduled_at",day.scheduledAt().toString());
        for (var point:draft.path("waypoints")) ((ObjectNode)point).put("id",UUID.randomUUID().toString());
        RideDraftFields.encode(draft);
        return draft;
    }

    private Occurrence occurrence(UUID club,UUID series,UUID occurrence,long expected) {
        var selected=db.query("""
                SELECT o.id,o.number,o.scheduled_at,o.status,o.revision FROM rides_schema.club_ride_occurrences o
                JOIN rides_schema.club_ride_series s ON s.id=o.series_id WHERE s.club_id=? AND s.id=? AND o.id=?
                """,(rs,n)->new Occurrence(rs.getObject(1,UUID.class),rs.getInt(2),rs.getTimestamp(3).toInstant(),
                rs.getString(4),rs.getLong(5)),club,series,occurrence).stream().findFirst()
                .orElseThrow(()->new ResponseStatusException(NOT_FOUND,"Club ride occurrence unavailable."));
        if(selected.revision()!=expected) throw new ResponseStatusException(CONFLICT,"This occurrence changed. Reload the club calendar.");
        return selected;
    }

    private static ObjectNode readObject(ObjectMapper json,String value) {
        try { return (ObjectNode)json.readTree(value); }
        catch(JsonProcessingException invalid) {throw new IllegalStateException("Invalid club ride template",invalid);}
    }

    private void requireFuture(Instant time) {
        if (!time.isAfter(clock.instant())) throw new ResponseStatusException(BAD_REQUEST,"Choose a future departure.");
    }

    private void activity(UUID club, UUID actor,String type,String message) {
        db.queryForObject("SELECT rides_schema.add_club_activity(?,?,?,?)",Object.class,club,actor,type,message);
    }
}
