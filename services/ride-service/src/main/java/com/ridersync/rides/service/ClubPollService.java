package com.ridersync.rides.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubPollService {
    private static final int PAGE_SIZE = 20;
    private static final TypeReference<List<Instant>> DATES = new TypeReference<>() {};
    private static final TypeReference<List<String>> LABELS = new TypeReference<>() {};
    private static final TypeReference<List<Integer>> INDICES = new TypeReference<>() {};
    private static final Set<String> MANAGERS = Set.of("OWNER", "ORGANIZER");
    private static final Set<String> DECISIONS = Set.of("VOTE", "ABSTAIN", "UNAVAILABLE");
    private final ClubService clubs;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final Clock clock;

    public ClubPollService(ClubService clubs, JdbcTemplate db, ObjectMapper json, Clock clock) {
        this.clubs = clubs;
        this.db = db;
        this.json = json;
        this.clock = clock;
    }

    public record Create(UUID requestId, String title, OffsetDateTime deadline,
                         List<OffsetDateTime> departures, List<String> routes) {}
    public record Ballot(String decision, List<Integer> availableDepartures, Integer routeChoice) {}
    public record Confirm(Integer departureChoice, Integer routeChoice, UUID rideId) {}
    public record Summary(UUID id, String title, Instant deadline, String status) {}
    public record Page(List<Summary> polls, boolean hasMore) {}
    public record MissingMember(UUID id, String displayName) {}
    public record Detail(Summary poll, List<Instant> departures, List<String> routes, List<Integer> departureVotes,
                         List<Integer> routeVotes, int responded, int members, List<MissingMember> missing,
                         Ballot myResponse, Integer chosenDeparture, Integer chosenRoute, UUID rideId,
                         String myRideStatus) {}
    private record Poll(UUID id, String title, Instant deadline, List<Instant> departures, List<String> routes,
                        boolean confirmed, Integer chosenDeparture, Integer chosenRoute, UUID rideId) {}
    private record Response(UUID id, String name, String role, Ballot ballot) {}
    private record RideAccess(UUID id, String status) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(UUID club, UUID actor, UUID before) {
        clubs.requireMember(club, actor, false);
        var polls = db.query("""
                SELECT id, title, deadline, confirmed_at IS NOT NULL AS confirmed
                FROM rides_schema.club_ride_polls
                WHERE club_id=? AND (CAST(? AS uuid) IS NULL OR (created_at,id) <
                    (SELECT created_at,id FROM rides_schema.club_ride_polls WHERE club_id=? AND id=?))
                ORDER BY created_at DESC,id DESC LIMIT ?
                """, (rs, index) -> summary(rs.getObject("id", UUID.class), rs.getString("title"),
                rs.getTimestamp("deadline").toInstant(), rs.getBoolean("confirmed")),
                club, before, club, before, PAGE_SIZE + 1);
        return new Page(polls.subList(0, Math.min(PAGE_SIZE, polls.size())), polls.size() > PAGE_SIZE);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Detail get(UUID club, UUID id, UUID actor) {
        clubs.requireMember(club, actor, false);
        return detail(club, poll(club, id), actor);
    }

    @Transactional
    public Detail create(UUID club, UUID actor, Create input) {
        clubs.requireOrganizer(club, actor, true);
        if (input == null || input.requestId() == null || input.deadline() == null || !hasOptions(input.departures())
                || !hasOptions(input.routes())) {
            throw bad("Choose a deadline and two to four departure and route options.");
        }
        String title = label(input.title(), 80, "poll title");
        Instant deadline = instant(input.deadline());
        var departures = input.departures().stream().map(ClubPollService::instant).toList();
        var routes = input.routes().stream().map(value -> label(value, 100, "route label")).toList();
        if (new HashSet<>(departures).size() != departures.size()
                || routes.stream().map(route -> route.toLowerCase(Locale.ROOT)).distinct().count() != routes.size()) {
            throw bad("Choose distinct departure and route options.");
        }
        var existing = db.query("""
                SELECT * FROM rides_schema.club_ride_polls WHERE club_id=? AND created_by=? AND request_id=?
                """, (rs, index) -> readPoll(rs), club, actor, input.requestId()).stream().findFirst();
        if (existing.isPresent()) {
            Poll prior = existing.get();
            if (!prior.title().equals(title) || !prior.deadline().equals(deadline)
                    || !prior.departures().equals(departures) || !prior.routes().equals(routes)) {
                throw conflict("This request already created a different ride poll.");
            }
            return detail(club, prior, actor);
        }
        if (!deadline.isAfter(clock.instant()) || departures.stream().anyMatch(departure -> !departure.isAfter(deadline))) {
            throw bad("Set the voting deadline in the future and before every proposed departure.");
        }
        UUID id = db.queryForObject("""
                INSERT INTO rides_schema.club_ride_polls(club_id,created_by,request_id,title,deadline,departures,routes)
                VALUES(?,?,?,?,?,?::jsonb,?::jsonb) RETURNING id
                """, UUID.class, club, actor, input.requestId(), title, Timestamp.from(deadline),
                encode(departures.stream().map(Instant::toString).toList()), encode(routes));
        clubs.activity(club, actor, "RIDE_POLL_OPENED", "A club ride poll is open: " + title);
        return detail(club, poll(club, id), actor);
    }

    @Transactional
    public Detail respond(UUID club, UUID id, UUID actor, Ballot input) {
        clubs.requireMember(club, actor, true);
        Poll poll = poll(club, id);
        if (poll.confirmed() || !poll.deadline().isAfter(clock.instant())) {
            throw conflict("Voting is closed for this ride poll.");
        }
        Ballot ballot = checkedBallot(input, poll);
        db.update("""
                INSERT INTO rides_schema.club_ride_poll_responses(club_id,poll_id,user_id,decision,available_departures,route_choice)
                VALUES(?,?,?,?,?::jsonb,?)
                ON CONFLICT(poll_id,user_id) DO UPDATE
                    SET decision=EXCLUDED.decision, available_departures=EXCLUDED.available_departures, route_choice=EXCLUDED.route_choice
                """, club, id, actor, ballot.decision(), encode(ballot.availableDepartures()), ballot.routeChoice());
        return detail(club, poll, actor);
    }

    @Transactional
    public Detail confirm(UUID club, UUID id, UUID actor, Confirm input) {
        if (input == null || input.rideId() == null) throw bad("Choose a private ride you own to confirm this plan.");
        clubs.requireOrganizer(club, actor, false);
        // Follow the club writers' account-before-club lock order. Riders joining after
        // this snapshot are omitted rather than invited without an account fence.
        var candidates = db.queryForList("""
                SELECT user_id FROM rides_schema.club_members WHERE club_id=? AND status='ACCEPTED'
                """, UUID.class, club);
        clubs.fenceAccounts(Stream.concat(candidates.stream(), Stream.of(actor)).toArray(UUID[]::new));
        clubs.requireOrganizer(club, actor, true);
        Poll poll = poll(club, id);
        if (!option(input.departureChoice(), poll.departures().size()) || !option(input.routeChoice(), poll.routes().size())) {
            throw bad("Choose one of this poll’s departure and route options.");
        }
        if (poll.confirmed()) {
            if (Objects.equals(poll.rideId(), input.rideId()) && poll.chosenDeparture().equals(input.departureChoice())
                    && poll.chosenRoute().equals(input.routeChoice())) return detail(club, poll, actor);
            throw conflict("This poll already has a confirmed plan.");
        }
        Instant departure = poll.departures().get(input.departureChoice());
        if (!departure.isAfter(clock.instant())) throw conflict("Choose a departure that is still in the future.");
        if (db.queryForList("""
                SELECT id FROM rides_schema.rides
                WHERE id=? AND creator_id=? AND status IN ('PLANNED', 'PUBLISHED') AND privacy='PRIVATE'
                  AND NOT immediate_departure AND scheduled_at=?
                FOR UPDATE
                """, UUID.class, input.rideId(), actor, Timestamp.from(departure)).isEmpty()) {
            throw conflict("Choose an upcoming private ride you own with that exact departure.");
        }
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.club_ride_polls WHERE confirmed_ride_id=?)
                """, Boolean.class, input.rideId()))) {
            throw conflict("That ride is already linked to a confirmed club plan.");
        }
        db.update("""
                UPDATE rides_schema.club_ride_polls SET confirmed_at=?,confirmed_ride_id=?,chosen_departure=?,chosen_route=?
                WHERE club_id=? AND id=?
                """, Timestamp.from(clock.instant()), input.rideId(), input.departureChoice(), input.routeChoice(), club, id);
        inviteMembers(club, id, actor, input.rideId(), candidates);
        clubs.activity(club, actor, "RIDE_POLL_CONFIRMED", "The club confirmed its ride plan: " + poll.title());
        return detail(club, poll(club, id), actor);
    }

    private void inviteMembers(UUID club, UUID poll, UUID actor, UUID ride, List<UUID> candidates) {
        String candidateIds = candidates.stream().map(UUID::toString).collect(Collectors.joining(",", "{", "}"));
        db.update("""
                INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status,invited_by,invited_at,joined_at)
                SELECT ?,m.user_id,'RIDER','INVITED',?,clock_timestamp(),clock_timestamp()
                FROM rides_schema.club_members m LEFT JOIN rides_schema.club_ride_poll_responses b
                    ON b.poll_id=? AND b.user_id=m.user_id AND b.club_id=m.club_id
                WHERE m.club_id=? AND m.status='ACCEPTED' AND m.user_id<>? AND m.user_id=ANY(CAST(? AS uuid[]))
                  AND b.decision IS DISTINCT FROM 'UNAVAILABLE'
                  AND NOT EXISTS (SELECT 1 FROM rides_schema.ride_moderation_removals x WHERE x.ride_id=? AND x.user_id=m.user_id)
                ON CONFLICT (ride_id,user_id) DO NOTHING
                """, ride, actor, poll, club, actor, candidateIds, ride);
    }

    private Detail detail(UUID club, Poll poll, UUID actor) {
        var responses = db.query("""
                SELECT m.user_id,m.display_name,m.role,b.decision,b.available_departures::text,b.route_choice
                FROM rides_schema.club_members m LEFT JOIN rides_schema.club_ride_poll_responses b
                    ON b.club_id=m.club_id AND b.poll_id=? AND b.user_id=m.user_id
                WHERE m.club_id=? AND m.status='ACCEPTED' ORDER BY lower(m.display_name),m.user_id
                """, (rs, index) -> {
            String decision = rs.getString("decision");
            Ballot ballot = decision == null ? null : new Ballot(decision, decode(rs.getString(5), INDICES),
                    rs.getObject("route_choice", Integer.class));
            return new Response(rs.getObject("user_id", UUID.class), rs.getString("display_name"), rs.getString("role"), ballot);
        }, poll.id(), club);
        var viewer = responses.stream().filter(member -> actor.equals(member.id())).findFirst()
                .orElseThrow(() -> new ResponseStatusException(FORBIDDEN, "Club membership is required."));
        var departureVotes = new java.util.ArrayList<>(Collections.nCopies(poll.departures().size(), 0));
        var routeVotes = new java.util.ArrayList<>(Collections.nCopies(poll.routes().size(), 0));
        int responded = 0;
        for (var member : responses) {
            Ballot ballot = member.ballot();
            if (ballot == null) continue;
            responded++;
            for (int option : ballot.availableDepartures()) departureVotes.set(option, departureVotes.get(option) + 1);
            if (ballot.routeChoice() != null) {
                int option = ballot.routeChoice();
                routeVotes.set(option, routeVotes.get(option) + 1);
            }
        }
        var missing = MANAGERS.contains(viewer.role()) ? responses.stream().filter(member -> member.ballot() == null)
                .map(member -> new MissingMember(member.id(), member.name())).toList() : List.<MissingMember>of();
        RideAccess ride = rideAccess(poll.rideId(), actor);
        return new Detail(summary(poll.id(), poll.title(), poll.deadline(), poll.confirmed()), poll.departures(), poll.routes(),
                departureVotes, routeVotes, responded, responses.size(), missing, viewer.ballot(),
                poll.chosenDeparture(), poll.chosenRoute(), ride.id(), ride.status());
    }

    private RideAccess rideAccess(UUID id, UUID actor) {
        if (id == null) return new RideAccess(null, null);
        return db.query("""
                SELECT CASE WHEN r.creator_id=? OR p.status='ACCEPTED' THEN r.id END AS accessible_id,
                       CASE WHEN r.creator_id=? THEN 'ACCEPTED' ELSE p.status END AS membership_status
                FROM rides_schema.rides r LEFT JOIN rides_schema.ride_participants p ON p.ride_id=r.id AND p.user_id=?
                WHERE r.id=?
                """, (rs, index) -> new RideAccess(rs.getObject("accessible_id", UUID.class), rs.getString("membership_status")),
                actor, actor, actor, id).stream().findFirst().orElse(new RideAccess(null, null));
    }

    private Poll poll(UUID club, UUID id) {
        return db.query("SELECT * FROM rides_schema.club_ride_polls WHERE club_id=? AND id=?",
                (rs, index) -> readPoll(rs), club, id).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Club ride poll unavailable."));
    }

    private Poll readPoll(ResultSet rs) throws SQLException {
        return new Poll(rs.getObject("id", UUID.class), rs.getString("title"), rs.getTimestamp("deadline").toInstant(),
                decode(rs.getString("departures"), DATES), decode(rs.getString("routes"), LABELS), rs.getTimestamp("confirmed_at") != null,
                rs.getObject("chosen_departure", Integer.class), rs.getObject("chosen_route", Integer.class),
                rs.getObject("confirmed_ride_id", UUID.class));
    }

    private Summary summary(UUID id, String title, Instant deadline, boolean confirmed) {
        return new Summary(id, title, deadline, confirmed ? "CONFIRMED" : deadline.isAfter(clock.instant()) ? "OPEN" : "CLOSED");
    }

    private static Ballot checkedBallot(Ballot ballot, Poll poll) {
        if (ballot == null || ballot.decision() == null || !DECISIONS.contains(ballot.decision())) throw bad("Choose how to respond.");
        var available = ballot.availableDepartures() == null ? List.<Integer>of() : ballot.availableDepartures();
        if (!"VOTE".equals(ballot.decision())) {
            if (!available.isEmpty() || ballot.routeChoice() != null) throw bad("Only votes include departure and route selections.");
            return new Ballot(ballot.decision(), List.of(), null);
        }
        if (available.isEmpty() || available.size() > poll.departures().size()
                || available.stream().anyMatch(index -> !option(index, poll.departures().size()))
                || new HashSet<>(available).size() != available.size()
                || (ballot.routeChoice() != null && !option(ballot.routeChoice(), poll.routes().size()))) {
            throw bad("Choose your available departures and, optionally, a route.");
        }
        return new Ballot("VOTE", available.stream().sorted().toList(), ballot.routeChoice());
    }

    private static boolean option(Integer value, int count) { return value != null && value >= 0 && value < count; }
    private static boolean hasOptions(List<?> list) {
        return list != null && list.size() >= 2 && list.size() <= 4 && list.stream().noneMatch(Objects::isNull);
    }

    private static String label(String raw, int max, String field) {
        String value = raw == null ? "" : raw.strip();
        if (value.isBlank() || value.length() > max || value.chars().anyMatch(Character::isISOControl)) {
            throw bad("Enter a " + field + " of up to " + max + " characters.");
        }
        return value;
    }

    private static Instant instant(OffsetDateTime time) { return time.toInstant().truncatedTo(ChronoUnit.MICROS); }
    private String encode(List<?> value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Unable to encode poll choices.", e); }
    }
    private <T> T decode(String value, TypeReference<T> type) {
        try { return json.readValue(value, type); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Unable to read poll choices.", e); }
    }
    private static ResponseStatusException bad(String reason) { return new ResponseStatusException(BAD_REQUEST, reason); }
    private static ResponseStatusException conflict(String reason) { return new ResponseStatusException(CONFLICT, reason); }
}
