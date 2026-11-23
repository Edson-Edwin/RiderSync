package com.ridersync.rental.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.DayOfWeek;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PickupScheduleService {
    public record Window(DayOfWeek day, String open, String close) {}
    public record Schedule(String timeZone, List<Window> windows) {}
    public record Snapshot(Schedule schedule, long revision) {}
    public record Update(Schedule schedule, Long expectedRevision) {}

    private record Unit(UUID owner, String key) {}
    private static final Pattern TIME = Pattern.compile("(?:[01][0-9]|2[0-3]):[0-5][0-9]");
    private static final TypeReference<List<Window>> WINDOWS = new TypeReference<>() {};
    private final JdbcTemplate db;
    private final ObjectMapper json;

    public PickupScheduleService(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Snapshot publicSchedule(UUID listing) {
        return read(unit(listing, null, true, false));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Snapshot ownerSchedule(UUID listing, UUID owner) {
        return read(unit(listing, owner, false, false));
    }

    // The caller already authorized viewing this listing.
    Schedule forListing(UUID listing, UUID owner) {
        return ownerSchedule(listing, owner).schedule();
    }

    @Transactional
    public Snapshot save(UUID listing, UUID owner, Update update) {
        if (update == null || update.expectedRevision() == null || update.expectedRevision() < 0) {
            throw new IllegalArgumentException("Review the current pickup schedule before editing.");
        }
        Schedule desired = normalized(update.schedule());
        Unit unit = unit(listing, owner, false, true);
        db.queryForObject("SELECT rental_schema.lock_fleet_unit(?)", Object.class, listing);
        Snapshot current = read(unit);
        long expected = update.expectedRevision();
        if (Objects.equals(current.schedule(), desired)
                && (current.revision() == expected || current.revision() - 1 == expected)) return current;
        if (current.revision() != expected) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Pickup hours changed. Reload and review the latest schedule.");
        }
        if (desired != null && !Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT FROM pg_timezone_names WHERE name=?)", Boolean.class, desired.timeZone()))) {
            throw new ListingFieldException("timeZone", "Choose a named time zone supported by the booking calendar.");
        }
        long next = current.revision() + 1;
        db.update("""
                INSERT INTO rental_schema.fleet_pickup_schedules(owner_user_id,unit_key,time_zone,windows,revision)
                VALUES(?,?,?,?::jsonb,?)
                ON CONFLICT(owner_user_id,unit_key) DO UPDATE
                SET time_zone=EXCLUDED.time_zone, windows=EXCLUDED.windows, revision=EXCLUDED.revision
                """, unit.owner(), unit.key(), desired == null ? null : desired.timeZone(),
                desired == null ? null : encode(desired.windows()), next);
        return new Snapshot(desired, next);
    }

    private Unit unit(UUID listing, UUID owner, boolean publiclyVisible, boolean lock) {
        String source = """
                SELECT l.owner_user_id,rental_schema.fleet_unit_key(l.id,l.motorcycle_id)
                FROM rental_schema.rental_listings l
                """;
        var rows = publiclyVisible ? db.query(source + """
                LEFT JOIN rental_schema.agencies a ON a.id=l.agency_id
                WHERE l.id=? AND l.status='ACTIVE' AND a.deleted_at IS NULL
                """, (rs, n) -> new Unit(rs.getObject(1, UUID.class), rs.getString(2)), listing)
                : db.query(source + " WHERE l.id=? AND l.owner_user_id=?" + (lock ? " FOR UPDATE" : ""),
                        (rs, n) -> new Unit(rs.getObject(1, UUID.class), rs.getString(2)), listing, owner);
        return rows.stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Bike schedule unavailable."));
    }

    private Snapshot read(Unit unit) {
        return db.query("""
                SELECT time_zone,windows::text,revision FROM rental_schema.fleet_pickup_schedules
                WHERE owner_user_id=? AND unit_key=?
                """, (rs, n) -> {
            String zone = rs.getString(1);
            return new Snapshot(zone == null ? null : new Schedule(zone, decode(rs.getString(2))), rs.getLong(3));
        }, unit.owner(), unit.key()).stream().findFirst().orElse(new Snapshot(null, 0));
    }

    private String encode(List<Window> slots) {
        try { return json.writeValueAsString(slots); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Could not encode pickup hours", failure); }
    }

    private List<Window> decode(String slots) {
        try { return List.copyOf(json.readValue(slots, WINDOWS)); }
        catch (JsonProcessingException failure) { throw new IllegalStateException("Could not read stored pickup hours", failure); }
    }

    static Schedule normalized(Schedule schedule) {
        if (schedule == null) return null;
        String zone = schedule.timeZone() == null ? "" : schedule.timeZone().strip();
        if (zone.length() > 80 || !ZoneId.getAvailableZoneIds().contains(zone)) {
            throw new ListingFieldException("timeZone", "Choose a named time zone, such as Asia/Kolkata.");
        }
        if (schedule.windows() == null || schedule.windows().isEmpty() || schedule.windows().size() > 28)
            throw new ListingFieldException("windows", "Add 1 to 28 pickup windows, up to four per day.");
        var sorted = new ArrayList<>(schedule.windows());
        for (Window window : sorted) {
            if (window == null || window.day() == null || window.open() == null || window.close() == null
                    || !TIME.matcher(window.open()).matches()
                    || !("24:00".equals(window.close()) || TIME.matcher(window.close()).matches())
                    || window.open().compareTo(window.close()) >= 0) {
                throw new ListingFieldException("windows", "Choose a day and a same-day opening and closing time.");
            }
        }
        sorted.sort(Comparator.comparing(Window::day).thenComparing(Window::open));
        Window previous = null;
        int dayCount = 0;
        for (Window window : sorted) {
            if (previous != null && previous.day() == window.day()) {
                if (++dayCount > 4 || previous.close().compareTo(window.open()) > 0)
                    throw new ListingFieldException("windows", "Use up to four non-overlapping windows per day.");
            } else {
                dayCount = 1;
            }
            previous = window;
        }
        return new Schedule(zone, List.copyOf(sorted));
    }

    static void requireAllowed(String field) {
        if (field != null) throw new BookingFieldException(HttpStatus.BAD_REQUEST, field,
                "startTime".equals(field) ? "Choose a pickup time within this motorcycle's published local hours."
                        : "Choose a return time within this motorcycle's published local hours.");
    }
}
