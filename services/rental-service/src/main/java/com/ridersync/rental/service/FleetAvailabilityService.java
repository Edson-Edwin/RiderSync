package com.ridersync.rental.service;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class FleetAvailabilityService {
    private static final int PAGE_SIZE = 50;
    private static final Set<String> KINDS = Set.of("MAINTENANCE", "EXTERNAL_RESERVATION", "TURNAROUND", "OTHER");
    private final JdbcTemplate db;
    private final Clock clock;

    public FleetAvailabilityService(JdbcTemplate db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    public record BlockInput(String kind, String note,
            @JsonFormat(shape=JsonFormat.Shape.STRING) Instant startTime,
            @JsonFormat(shape=JsonFormat.Shape.STRING) Instant endTime, Long expectedRevision) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Block(UUID id, UUID listingId, String bikeTitle, String kind, String note, Instant startTime,
                        Instant endTime, long revision, String action, Instant changedAt) {}
    public record Conflict(String type, UUID id, String status, Instant startTime, Instant endTime) {}
    public record Page(List<Block> items, boolean hasMore) {}

    public static class ScheduleConflict extends RuntimeException {
        public final String code;
        public final List<Conflict> conflicts;
        public final boolean hasMore;
        ScheduleConflict(String message, String code, List<Conflict> conflicts, boolean hasMore) {
            super(message);
            this.code = code;
            this.conflicts = List.copyOf(conflicts);
            this.hasMore = hasMore;
        }
    }

    record Window(Timestamp start, Timestamp end) {
        static Window of(Instant from, Instant to) {
            if (from == null || to == null || from.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                    || to.isAfter(Instant.parse("9999-12-31T23:59:59.999999Z"))) {
                throw new IllegalArgumentException("Enter pickup and return times with a UTC offset.");
            }
            from = from.truncatedTo(ChronoUnit.MICROS);
            to = to.truncatedTo(ChronoUnit.MICROS);
            if (!to.isAfter(from)) throw new IllegalArgumentException("Return must be later than pickup.");
            return new Window(Timestamp.from(from), Timestamp.from(to));
        }
    }

    private static final RowMapper<Block> BLOCK = (rs, row) -> new Block(rs.getObject("id",UUID.class),
            rs.getObject("listing_id",UUID.class), rs.getString("bike_title"), rs.getString("kind"), rs.getString("note"),
            readTime(rs,"starts"), readTime(rs,"ends"), rs.getLong("revision"), rs.getString("action"), readTime(rs,"changed_at"));

    private static Instant readTime(ResultSet rs, String column) throws SQLException {
        var time = rs.getTimestamp(column);
        return time == null ? null : time.toInstant();
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Availability(boolean available, String pickupTimeZone, String pickupLocalTime, String returnLocalTime) {}
    private record AvailabilityRow(boolean available, String problem, String zone, int pickupOffset, int returnOffset) {}

    public boolean available(UUID unit, Instant start, Instant end) {
        return check(unit, start, end).available();
    }

    public Availability check(UUID unit, Instant start, Instant end) {
        var window = Window.of(start,end);
        Instant pickup=window.start().toInstant(), dropoff=window.end().toInstant();
        BookingService.requirePickupLead(pickup, clock);
        var row = db.query("""
                WITH request AS (SELECT ?::timestamptz AS pickup, ?::timestamptz AS dropoff)
                SELECT NOT EXISTS(SELECT 1 FROM rental_schema.fleet_conflicts(l.id,tstzrange(request.pickup,request.dropoff,'[)'),NULL)),
                       rental_schema.pickup_schedule_problem(l.id,request.pickup,request.dropoff), s.time_zone,
                       rental_schema.pickup_zone_offset(request.pickup,s.time_zone),
                       rental_schema.pickup_zone_offset(request.dropoff,s.time_zone)
                FROM rental_schema.rental_listings l LEFT JOIN rental_schema.agencies a ON a.id=l.agency_id
                LEFT JOIN rental_schema.fleet_pickup_schedules s ON s.owner_user_id=l.owner_user_id
                    AND s.unit_key=rental_schema.fleet_unit_key(l.id,l.motorcycle_id)
                CROSS JOIN request WHERE l.id=? AND l.status='ACTIVE' AND a.deleted_at IS NULL
                """, (rs,n) -> new AvailabilityRow(rs.getBoolean(1),rs.getString(2),rs.getString(3),rs.getInt(4),rs.getInt(5)),
                window.start(),window.end(),unit).stream().findFirst()
                .orElseThrow(FleetAvailabilityService::unavailable);
        PickupScheduleService.requireAllowed(row.problem());
        if (row.zone() == null) return new Availability(row.available(), null, null, null);
        return new Availability(row.available(), row.zone(), pickup.atOffset(ZoneOffset.ofTotalSeconds(row.pickupOffset())).toString(),
                dropoff.atOffset(ZoneOffset.ofTotalSeconds(row.returnOffset())).toString());
    }

    private void requireOwner(UUID owner, UUID unit, boolean lock) {
        var result = db.queryForList("SELECT id FROM rental_schema.rental_listings WHERE id=? AND owner_user_id=?"
                + (lock ? " FOR UPDATE" : ""), UUID.class, unit, owner);
        if (result.isEmpty()) throw unavailable();
        if (lock) db.queryForObject("SELECT rental_schema.lock_fleet_unit(?)",Object.class,unit);
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND,"Bike schedule unavailable.");
    }

    @Transactional(readOnly=true)
    public Page list(UUID owner, UUID unit, int page) {
        requireOwner(owner,unit,false);
        return page(db.query("""
                SELECT id, ?::uuid AS listing_id, NULL AS bike_title,kind,note,lower(period) AS starts,upper(period) AS ends,
                       revision,NULL AS action,NULL::timestamptz AS changed_at
                FROM rental_schema.fleet_blocks WHERE owner_user_id=? AND removed_at IS NULL
                    AND rental_schema.fleet_unit_key(listing_id,motorcycle_id) =
                        (SELECT rental_schema.fleet_unit_key(id,motorcycle_id) FROM rental_schema.rental_listings WHERE id=?)
                ORDER BY lower(period),id LIMIT ? OFFSET ?
                """, BLOCK,unit,owner,unit,PAGE_SIZE+1,offset(page)));
    }

    @Transactional(readOnly=true)
    public Page history(UUID owner, UUID unit, int page) {
        boolean visible = Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rental_schema.rental_listings WHERE id=? AND owner_user_id=?)
                    OR EXISTS(SELECT 1 FROM rental_schema.fleet_block_history WHERE listing_id=? AND owner_user_id=?)
                """,Boolean.class,unit,owner,unit,owner));
        if (!visible) throw unavailable();
        return page(db.query("""
                SELECT id,listing_id,NULL AS bike_title,kind,note,lower(period) AS starts,upper(period) AS ends,
                       revision,action,changed_at FROM rental_schema.fleet_block_history
                WHERE owner_user_id=? AND (listing_id=? OR rental_schema.fleet_unit_key(listing_id,motorcycle_id)=(
                    SELECT rental_schema.fleet_unit_key(id,motorcycle_id) FROM rental_schema.rental_listings WHERE id=? AND owner_user_id=?
                )) ORDER BY changed_at DESC,id,revision DESC LIMIT ? OFFSET ?
                """,BLOCK,owner,unit,unit,owner,PAGE_SIZE+1,offset(page)));
    }

    public Page calendar(UUID owner, Instant start, Instant end, int page) {
        var window=Window.of(start,end);
        if (Duration.between(start,end).compareTo(Duration.ofDays(93))>0) throw new IllegalArgumentException("Choose a calendar range of 93 days or less.");
        return page(db.query("""
                SELECT b.id,l.id AS listing_id,COALESCE(NULLIF(l.bike_title,''),concat_ws(' ',l.make,l.model)) AS bike_title,
                       b.kind,b.note,lower(b.period) AS starts,upper(b.period) AS ends,b.revision,
                       NULL AS action,NULL::timestamptz AS changed_at
                FROM rental_schema.fleet_blocks b CROSS JOIN LATERAL (
                    SELECT id,bike_title,make,model FROM rental_schema.rental_listings
                    WHERE owner_user_id=b.owner_user_id AND rental_schema.fleet_unit_key(id,motorcycle_id)=rental_schema.fleet_unit_key(b.listing_id,b.motorcycle_id)
                    ORDER BY (id=b.listing_id) DESC,(status='ACTIVE') DESC,id LIMIT 1
                ) l WHERE b.owner_user_id=? AND b.removed_at IS NULL AND b.period && tstzrange(?,?,'[)')
                ORDER BY lower(b.period),b.listing_id,b.id LIMIT ? OFFSET ?
                """,BLOCK,owner,window.start(),window.end(),PAGE_SIZE+1,offset(page)));
    }
    private static int offset(int page) {
        if(page<0 || page>100000) throw new IllegalArgumentException("Invalid schedule page.");
        return page*PAGE_SIZE;
    }
    private static Page page(List<Block> rows) {
        return new Page(List.copyOf(rows.subList(0,Math.min(PAGE_SIZE,rows.size()))),rows.size()>PAGE_SIZE);
    }

    private record Saved(long revision, boolean removed, String kind, String note, Timestamp start, Timestamp end) {}
    private Saved existing(UUID unit, UUID id) {
        return db.query("""
                SELECT revision,removed_at IS NOT NULL,kind,note,lower(period),upper(period)
                FROM rental_schema.fleet_blocks b WHERE id=? AND EXISTS(
                    SELECT 1 FROM rental_schema.rental_listings l WHERE l.id=? AND l.owner_user_id=b.owner_user_id
                      AND rental_schema.fleet_unit_key(l.id,l.motorcycle_id)=rental_schema.fleet_unit_key(b.listing_id,b.motorcycle_id)
                )
                """, (rs,row)->new Saved(rs.getLong(1),rs.getBoolean(2),rs.getString(3),rs.getString(4),
                rs.getTimestamp(5),rs.getTimestamp(6)),id,unit).stream().findFirst().orElse(null);
    }
    private static ScheduleConflict stale() {
        return new ScheduleConflict("The schedule changed. Refresh and review the latest revision.","STALE_REVISION",List.of(),false);
    }

    @Transactional
    public void save(UUID owner, UUID unit, UUID id, BlockInput input) {
        requireOwner(owner,unit,true);
        if (input==null || input.kind()==null || !KINDS.contains(input.kind()) || input.expectedRevision()==null || input.expectedRevision()<0)
            throw new IllegalArgumentException("Choose a block type and a valid reviewed revision.");
        String note = input.note()==null ? "" : input.note().strip();
        if(note.isEmpty() || note.codePointCount(0,note.length())>240 || note.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Enter a private reason of 1 to 240 characters without control characters.");
        var window = Window.of(input.startTime(),input.endTime());
        var old = existing(unit,id);
        if(old!=null && !old.removed() && old.kind().equals(input.kind()) && old.note().equals(note)
                && old.start().equals(window.start()) && old.end().equals(window.end())
                && (old.revision()==input.expectedRevision() || old.revision()-1==input.expectedRevision())) return;
        if((old == null && input.expectedRevision()!=0) || (old!=null && (old.removed() || old.revision()!=input.expectedRevision()))) throw stale();
        if(!window.end().toInstant().isAfter(clock.instant())) throw new IllegalArgumentException("The block must end in the future.");
        var conflicts = db.query("""
                SELECT type,id,status,lower(period),upper(period) FROM rental_schema.fleet_conflicts(?,tstzrange(?,?,'[)'),?)
                ORDER BY lower(period),type,id LIMIT 21
                """, (rs,row)-> new Conflict(rs.getString(1),rs.getObject(2,UUID.class),rs.getString(3),
                    rs.getTimestamp(4).toInstant(),rs.getTimestamp(5).toInstant()),unit,window.start(),window.end(),id);
        if (!conflicts.isEmpty()) throw new ScheduleConflict("This bike already has a booking or block in that interval. Review the conflicts before changing the schedule.",
                "OVERLAP",conflicts.subList(0,Math.min(conflicts.size(),20)),conflicts.size()>20);
        if(old==null) {
            int inserted = db.update("""
                    INSERT INTO rental_schema.fleet_blocks(listing_id,id,owner_user_id,kind,note,period,revision)
                    VALUES(?,?,?,?,?,tstzrange(?,?,'[)'),1)
                    ON CONFLICT (id) DO NOTHING
                    """,unit,id,owner,input.kind(),note,window.start(),window.end());
            if (inserted == 0) throw stale();
        } else {
            db.update("""
                    UPDATE rental_schema.fleet_blocks SET kind=?,note=?,period=tstzrange(?,?,'[)'),revision=revision+1
                    WHERE owner_user_id=? AND id=?
                    """,input.kind(),note,window.start(),window.end(),owner,id);
        }
    }

    @Transactional
    public void remove(UUID owner, UUID unit, UUID id, long expectedRevision) {
        requireOwner(owner,unit,true);
        if(expectedRevision<1) throw new IllegalArgumentException("Choose the reviewed block revision.");
        var old = existing(unit,id);
        if(old!=null && old.removed() && old.revision()-1==expectedRevision) return;
        if(old==null || old.removed() || old.revision()!=expectedRevision) throw stale();
        db.update("UPDATE rental_schema.fleet_blocks SET removed_at=clock_timestamp(),revision=revision+1 WHERE owner_user_id=? AND id=?",owner,id);
    }
}
