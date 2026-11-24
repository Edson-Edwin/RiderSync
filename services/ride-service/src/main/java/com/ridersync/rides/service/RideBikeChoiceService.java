package com.ridersync.rides.service;

import com.ridersync.rides.client.GarageRideIdentities;
import com.ridersync.rides.client.GarageRideIdentities.Key;
import com.ridersync.rides.client.GarageRideIdentities.Label;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RideBikeChoiceService {
    public record Edit(String kind, UUID garageBikeId, String make, String model, Boolean shareWithRide, UUID expectedRevision) {}
    public record Mine(String kind, UUID garageBikeId, String make, String model, boolean shareWithRide, UUID revision,
                       Boolean garageAvailable) {}
    public record SharedBike(UUID userId, String make, String model) {}
    public record SharedPage(List<SharedBike> items, boolean hasMore) {}
    private record Choice(String kind, UUID bike, String make, String model, boolean share) {}
    private record MemberChoice(boolean live, UUID revision, UUID previousRevision, Choice choice) {}
    private record Candidate(UUID rider, UUID bike, String make, String model, UUID revision) {}
    private static final int PAGE_SIZE = 50;
    private final JdbcTemplate db;
    private final GarageRideIdentities garage;
    private final TransactionTemplate transactions;

    public RideBikeChoiceService(JdbcTemplate db,GarageRideIdentities garage,PlatformTransactionManager manager) {
        this.db = db;
        this.garage = garage;
        this.transactions = new TransactionTemplate(manager);
    }
    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND,"Bike choices are available to confirmed ride participants.");
    }
    private static ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"The ride or choice changed. Refresh before saving.");
    }
    private static ResponseStatusException invalid(String detail) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,detail);
    }
    private MemberChoice member(UUID ride,UUID rider) {
        if (rider==null) throw missing();
        return db.query("""
                SELECT r.status IN ('PLANNED','PUBLISHED','ACTIVE'),coalesce(c.revision,p.bike_choice_epoch,p.id,r.bike_choice_epoch,r.id),
                       c.previous_revision,coalesce(c.kind,'NOT_DECIDED'),c.garage_bike_id,c.make,c.model,coalesce(c.share_with_ride,false)
                FROM rides_schema.rides r
                LEFT JOIN rides_schema.ride_participants p ON p.ride_id=r.id AND p.user_id=?
                LEFT JOIN rides_schema.ride_bike_choices c ON c.ride_id=r.id AND c.user_id=?
                WHERE r.id=? AND (r.creator_id=? OR p.status='ACCEPTED') AND rides_schema.bike_choice_account_active(?)
                """,(rs,row)->new MemberChoice(rs.getBoolean(1),rs.getObject(2,UUID.class),rs.getObject(3,UUID.class),
                    new Choice(rs.getString(4),rs.getObject(5,UUID.class),rs.getString(6),rs.getString(7),rs.getBoolean(8))),
                    rider,rider,ride,rider,rider).stream().findFirst().orElseThrow(RideBikeChoiceService::missing);
    }

    public Mine mine(UUID ride,UUID rider) {
        var state = member(ride,rider);
        Choice choice = state.choice();
        if (choice.bike()==null)
            return new Mine(choice.kind(),null,choice.make(),choice.model(),state.live() && choice.share(),state.revision(),null);
        var key = new Key(rider,choice.bike());
        Label label = null;
        Boolean available = null;
        try {
            label = garage.lookup(List.of(key)).get(key);
            available = label!=null;
        } catch (ResponseStatusException failure) {
            if (failure.getStatusCode()!=HttpStatus.SERVICE_UNAVAILABLE) throw failure;
        }
        // An owner may withdraw sharing or leave while auth is waking up.
        if (!member(ride,rider).equals(state)) throw stale();
        return new Mine(choice.kind(),choice.bike(),label==null?null:label.make(),label==null?null:label.model(),
                state.live() && choice.share() && !Boolean.FALSE.equals(available),state.revision(),available);
    }

    private static String identity(String value) {
        if (value==null || value.isBlank()) return null;
        String trimmed = value.strip();
        if (trimmed.codePointCount(0,trimmed.length())>100 || trimmed.codePoints().anyMatch(Character::isISOControl))
            throw invalid("Make and model must each be at most 100 characters without control characters.");
        return trimmed;
    }
    private static Choice requested(Edit edit) {
        if (edit==null || edit.kind()==null || !Set.of("GARAGE","BORROWED","RENTED","NOT_DECIDED").contains(edit.kind())
                || edit.expectedRevision()==null || edit.shareWithRide()==null)
            throw invalid("Choose a bike option and review who can see it.");
        String make = identity(edit.make()), model = identity(edit.model());
        boolean shared = edit.shareWithRide();
        if (edit.kind().equals("GARAGE")) {
            if (edit.garageBikeId()==null || make!=null || model!=null) throw invalid("Choose a motorcycle from your garage.");
        } else if (edit.garageBikeId()!=null) {
            throw invalid("Only a garage choice can reference a saved motorcycle.");
        } else if (edit.kind().equals("NOT_DECIDED")) {
            if (shared || make!=null || model!=null) throw invalid("An undecided choice is private.");
        } else if ((make==null)!=(model==null) || (shared && make==null)) {
            throw invalid("Enter both make and model to share a borrowed or rented motorcycle.");
        }
        return new Choice(edit.kind(),edit.garageBikeId(),make,model,shared);
    }

    public void save(UUID ride,UUID rider,Edit edit) {
        var before = member(ride,rider);
        Choice choice = requested(edit);
        boolean retry = edit.expectedRevision().equals(before.previousRevision()) && choice.equals(before.choice());
        if (!before.revision().equals(edit.expectedRevision()) && !retry) throw stale();
        // Withdrawals never require an external service. A new garage bike or a new sharing grant must be verified.
        if (!retry && !choice.equals(before.choice()) && choice.bike()!=null
                && (choice.share() || !choice.bike().equals(before.choice().bike()))) {
            Key key = new Key(rider,choice.bike());
            if (!garage.lookup(List.of(key)).containsKey(key)) throw invalid("Choose an available motorcycle from your own garage.");
        }
        transactions.executeWithoutResult(tx -> {
            // Other ride operations acquire the ride lock first. Never hold a database connection during an HTTP garage lookup.
            if (db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,ride).isEmpty()) throw missing();
            db.queryForList("SELECT id FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=? FOR SHARE",UUID.class,ride,rider);
            var current = member(ride,rider);
            if (!current.live()) {
                if (choice.kind().equals("NOT_DECIDED")) return;
                throw new ResponseStatusException(HttpStatus.CONFLICT,"Bike choices are closed for this ride.");
            }
            if (!current.revision().equals(edit.expectedRevision())) {
                if (edit.expectedRevision().equals(current.previousRevision()) && choice.equals(current.choice())) return;
                throw stale();
            }
            if (choice.equals(current.choice())) return;
            db.update("""
                    INSERT INTO rides_schema.ride_bike_choices(ride_id,user_id,kind,garage_bike_id,make,model,share_with_ride,previous_revision)
                    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(ride_id,user_id) DO UPDATE SET kind=excluded.kind,
                    garage_bike_id=excluded.garage_bike_id,make=excluded.make,model=excluded.model,share_with_ride=excluded.share_with_ride,
                    previous_revision=excluded.previous_revision,revision=gen_random_uuid()
                    """,ride,rider,choice.kind(),choice.bike(),choice.make(),choice.model(),choice.share(),current.revision());
        });
    }

    private List<Candidate> candidates(UUID ride,int page) {
        return db.query("""
                SELECT c.user_id,c.garage_bike_id,c.make,c.model,c.revision FROM rides_schema.ride_bike_choices c
                JOIN rides_schema.rides r ON r.id=c.ride_id
                LEFT JOIN rides_schema.ride_participants p ON p.ride_id=c.ride_id AND p.user_id=c.user_id
                WHERE c.ride_id=? AND r.status IN ('PLANNED','PUBLISHED','ACTIVE') AND c.share_with_ride
                  AND (r.creator_id=c.user_id OR p.status='ACCEPTED') AND rides_schema.bike_choice_account_active(c.user_id)
                ORDER BY c.user_id LIMIT ? OFFSET ?
                """,(rs,row)->new Candidate(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getString(3),
                rs.getString(4),rs.getObject(5,UUID.class)),ride,PAGE_SIZE+1,page*PAGE_SIZE);
    }
    public SharedPage shared(UUID ride,UUID rider,int page) {
        if (page<0 || page>100000) throw invalid("Invalid roster page.");
        MemberChoice viewer = member(ride,rider);
        if (!viewer.live()) return new SharedPage(List.of(),false);
        var all = candidates(ride,page);
        var entries = all.subList(0,Math.min(PAGE_SIZE,all.size()));
        var keys = entries.stream().filter(c->c.bike()!=null).map(c->new Key(c.rider(),c.bike())).toList();
        Map<Key,Label> verified = keys.isEmpty() ? Map.of() : garage.lookup(keys);
        if (!member(ride,rider).equals(viewer) || !all.equals(candidates(ride,page))) throw stale();
        List<SharedBike> shared = new ArrayList<>();
        for (var entry : entries) {
            Label label = entry.bike()==null ? new Label(entry.make(),entry.model()) : verified.get(new Key(entry.rider(),entry.bike()));
            if (label!=null) shared.add(new SharedBike(entry.rider(),label.make(),label.model()));
        }
        return new SharedPage(List.copyOf(shared),all.size()>PAGE_SIZE);
    }
}
