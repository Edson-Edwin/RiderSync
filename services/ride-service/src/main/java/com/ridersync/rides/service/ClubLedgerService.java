package com.ridersync.rides.service;

import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.ridersync.rides.service.ClubService.Duty.TREASURER;

@Service
public class ClubLedgerService {
    public record Renewal(UUID memberId,String memberName,LocalDate dueDate,long amountMinor,UUID confirmedBy,Instant confirmedAt) {}
    public record Trip(UUID rideId,String title) {}
    public record Share(UUID memberId,String memberName,long amountMinor) {}
    public record Expense(UUID id,UUID rideId,String label,long amountMinor,UUID createdBy,Instant closedAt,List<Share> shares) {}
    public record Ledger(boolean canManage,List<Renewal> renewals,List<Trip> trips,List<Expense> expenses) {}
    public record NewExpense(UUID rideId,String label,Long amountMinor) {}

    private final JdbcTemplate db;
    private final ClubService clubs;
    public ClubLedgerService(JdbcTemplate db,ClubService clubs) { this.db=db; this.clubs=clubs; }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Ledger ledger(UUID club,UUID actor) {
        return readLedger(club,actor,null,0);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Ledger page(UUID club,UUID actor,int page) {
        if(page<0) throw new ResponseStatusException(BAD_REQUEST,"Page must be zero or greater.");
        return readLedger(club,actor,25,25L*page);
    }

    private Ledger readLedger(UUID club,UUID actor,Integer limit,long offset) {
        boolean manager=clubs.access(club,actor).duties().contains(TREASURER);
        var renewals=db.query("""
            SELECT n.member_id,COALESCE(m.display_name,'Former member'),n.due_date,n.amount_minor,n.confirmed_by,n.confirmed_at
            FROM rides_schema.club_renewals n LEFT JOIN rides_schema.club_members m
            ON m.club_id=n.club_id AND m.user_id=n.member_id WHERE n.club_id=? AND (? OR n.member_id=?)
            ORDER BY n.due_date DESC, m.display_name,n.id LIMIT ? OFFSET ?
            """,(r,n)->new Renewal(r.getObject(1,UUID.class),r.getString(2),r.getDate(3).toLocalDate(),r.getLong(4),
            r.getObject(5,UUID.class),r.getTimestamp(6)==null?null:r.getTimestamp(6).toInstant()),club,manager,actor,limit,offset);
        var trips=db.query("""
            SELECT r.id,r.title FROM rides_schema.club_ledger_trip_members t JOIN rides_schema.rides r ON r.id=t.ride_id
            WHERE t.club_id=? AND t.user_id=? ORDER BY r.scheduled_at DESC NULLS LAST,r.id LIMIT ? OFFSET ?
            """,(r,n)->new Trip(r.getObject(1,UUID.class),r.getString(2)),club,actor,limit,offset);
        Map<UUID,Expense> expenses=new LinkedHashMap<>();
        // One result set for all visible shares. Final shares survive account departure.
        db.query("""
            WITH visible AS (
              SELECT e.* FROM rides_schema.club_expenses e JOIN rides_schema.club_ledger_trip_members t
                ON t.club_id=e.club_id AND t.ride_id=e.ride_id WHERE e.club_id=? AND t.user_id=? ORDER BY e.created_at DESC,e.id LIMIT ? OFFSET ?
            ), shares AS (
              SELECT s.expense_id,s.member_id,m.display_name,COALESCE(s.final_minor,
                 e.amount_minor / count(*) OVER w + CASE WHEN row_number() OVER ord <= e.amount_minor % count(*) OVER w
                 THEN 1 ELSE 0 END) AS amount
              FROM visible e JOIN rides_schema.club_expense_shares s ON s.expense_id=e.id
              LEFT JOIN rides_schema.club_members m ON m.club_id=e.club_id AND m.user_id=s.member_id
              WHERE e.closed_at IS NOT NULL OR EXISTS (SELECT 1 FROM rides_schema.club_ledger_trip_members t
                WHERE t.club_id=e.club_id AND t.ride_id=e.ride_id AND t.user_id=s.member_id)
              WINDOW w AS (PARTITION BY e.id), ord AS (PARTITION BY e.id ORDER BY s.member_id,s.id)
            )
            SELECT e.id,e.ride_id,e.label,e.amount_minor,e.created_by,e.closed_at,
                   s.expense_id,s.member_id,COALESCE(s.display_name,'Former member'),s.amount
            FROM visible e LEFT JOIN shares s ON s.expense_id=e.id ORDER BY e.created_at DESC,e.id,s.member_id
            """,r->{
                UUID id=r.getObject(1,UUID.class);
                Expense e=expenses.get(id);
                if(e==null) {
                    e=new Expense(id,r.getObject(2,UUID.class),r.getString(3),r.getLong(4),r.getObject(5,UUID.class),
                            r.getTimestamp(6)==null?null:r.getTimestamp(6).toInstant(),new ArrayList<>());
                    expenses.put(id,e);
                }
                if(r.getObject(7)!=null) e.shares().add(new Share(r.getObject(8,UUID.class),r.getString(9),r.getLong(10)));
            },club,actor,limit,offset);
        return new Ledger(manager,renewals,trips,List.copyOf(expenses.values()));
    }

    @Transactional
    public void renewal(UUID club, UUID actor, UUID member, LocalDate due, Long amount, boolean confirm) {
        clubs.requireDuty(club,actor,TREASURER,true);
        validateAmount(amount);
        if (!Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND user_id=? AND status='ACCEPTED')
                """,Boolean.class,club,member))) throw missing();
        if(confirm) {
            int changed=db.update("""
                UPDATE rides_schema.club_renewals SET confirmed_at=COALESCE(confirmed_at,clock_timestamp()),
                  confirmed_by=CASE WHEN confirmed_at IS NULL THEN ? ELSE confirmed_by END
                WHERE club_id=? AND member_id=? AND due_date=? AND amount_minor=?
                """,actor,club,member,Date.valueOf(due),amount);
            if(changed==0) throw conflict("The renewal amount changed or the renewal does not exist. Refresh before confirming.");
        } else {
            int changed=db.update("""
                INSERT INTO rides_schema.club_renewals(club_id,member_id,due_date,amount_minor) VALUES(?,?,?,?)
                ON CONFLICT(club_id,member_id,due_date) DO UPDATE SET amount_minor=excluded.amount_minor
                WHERE club_renewals.confirmed_at IS NULL OR club_renewals.amount_minor=excluded.amount_minor
                """,club,member,Date.valueOf(due),amount);
            if(changed==0) throw conflict("A confirmed renewal is final.");
        }
    }

    @Transactional
    public void create(UUID club, UUID actor, UUID id, NewExpense input) {
        clubs.requireMember(club,actor,true);
        validateAmount(input.amountMinor());
        String label=input.label()==null?"":input.label().strip();
        if(label.isBlank() || label.length()>120 || label.chars().anyMatch(Character::isISOControl))
            throw new ResponseStatusException(BAD_REQUEST,"Enter an expense label of 1–120 characters.");
        requireTrip(club,input.rideId(),actor);
        if(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM rides_schema.club_expense_cancellations WHERE expense_id=?)",Boolean.class,id)))
            throw conflict("This proposal was cancelled when its creator left. Use a new expense ID.");
        int changed=db.update("""
            INSERT INTO rides_schema.club_expenses(id,club_id,ride_id,created_by,label,amount_minor)
              VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING
            """,id,club,input.rideId(),actor,label,input.amountMinor());
        if(changed==0 && !Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM rides_schema.club_expenses WHERE id=? AND club_id=? AND ride_id=?
              AND created_by=? AND label=? AND amount_minor=?)
            """,Boolean.class,id,club,input.rideId(),actor,label,input.amountMinor())))
            throw conflict("Use a new expense ID.");
    }

    private record Locked(UUID ride,UUID creator,long amount,boolean closed) {}
    private Locked expense(UUID club,UUID actor,UUID id) {
        clubs.requireMember(club,actor,true);
        Locked row=db.query("""
            SELECT ride_id,created_by,amount_minor,closed_at IS NOT NULL FROM rides_schema.club_expenses
            WHERE club_id=? AND id=? FOR UPDATE
            """,(r,n)->new Locked(r.getObject(1,UUID.class),r.getObject(2,UUID.class),r.getLong(3),r.getBoolean(4)),
            club,id).stream().findFirst().orElseThrow(ClubLedgerService::missing);
        requireTrip(club,row.ride(),actor);
        return row;
    }

    private void requireTrip(UUID club,UUID ride,UUID actor) {
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM rides_schema.club_ledger_trip_members WHERE club_id=? AND ride_id=? AND user_id=?)
            """,Boolean.class,club,ride,actor))) throw missing();
    }

    @Transactional
    public void participate(UUID club,UUID actor,UUID id,boolean join) {
        Locked row=expense(club,actor,id);
        if(row.closed()) throw conflict("The split is final.");
        if(join) {
            db.update("""
                INSERT INTO rides_schema.club_expense_shares(club_id,expense_id,member_id) VALUES(?,?,?)
                ON CONFLICT(expense_id,member_id) DO NOTHING
                """,club,id,actor);
            if(db.queryForObject("SELECT count(*) FROM rides_schema.club_expense_shares WHERE expense_id=?",Long.class,id)>row.amount())
                throw conflict("There are more participants than paise to split.");
        } else db.update("DELETE FROM rides_schema.club_expense_shares WHERE expense_id=? AND member_id=?",id,actor);
    }

    @Transactional
    public void close(UUID club,UUID actor,UUID id) {
        Locked row=expense(club,actor,id);
        if(!actor.equals(row.creator())) throw new ResponseStatusException(FORBIDDEN,"Only the expense creator can finalize the split.");
        if(row.closed()) return;
        db.update("""
            DELETE FROM rides_schema.club_expense_shares s WHERE s.expense_id=? AND NOT EXISTS (
              SELECT 1 FROM rides_schema.club_ledger_trip_members t WHERE t.club_id=s.club_id AND t.ride_id=? AND t.user_id=s.member_id)
            """,id,row.ride());
        int count=db.update("""
            WITH ranked AS (SELECT id,row_number() OVER(ORDER BY member_id) AS rank,count(*) OVER() AS total
                              FROM rides_schema.club_expense_shares WHERE expense_id=?)
            UPDATE rides_schema.club_expense_shares s SET final_minor=CAST(? AS bigint)/r.total+
                CASE WHEN r.rank<=CAST(? AS bigint)%r.total THEN 1 ELSE 0 END
              FROM ranked r WHERE r.id=s.id
            """,id,row.amount(),row.amount());
        if(count==0) throw conflict("At least one rider must join this expense.");
        db.update("UPDATE rides_schema.club_expenses SET closed_at=clock_timestamp() WHERE id=?",id);
    }

    private static void validateAmount(Long amount) {
        if(amount==null || amount<1 || amount>10000000000L)
            throw new ResponseStatusException(BAD_REQUEST,"Enter a positive amount up to 100,000,000 INR in paise.");
    }
    private static ResponseStatusException missing(){return new ResponseStatusException(NOT_FOUND,"Ledger item unavailable.");}
    private static ResponseStatusException conflict(String text){return new ResponseStatusException(CONFLICT,text);}
}
