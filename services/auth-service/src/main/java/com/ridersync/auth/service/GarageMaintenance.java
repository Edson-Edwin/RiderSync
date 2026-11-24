package com.ridersync.auth.service;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class GarageMaintenance {
    private static final int PAGE_SIZE=25;
    private static final String SOURCE="OWNER_ENTERED";
    public record HistoryInput(String kind,String recordedOn,BigDecimal odometerKm,String note) {}
    public record ReminderInput(String kind,String label,String dueOn,BigDecimal dueKm) {}
    public record Entry(UUID id,String kind,LocalDate recordedOn,Integer odometerKm,String note,String source) {}
    public record Reminder(UUID id,String kind,String label,LocalDate dueOn,Integer dueKm,String status,String source) {}
    public record Summary(Integer odometerKm,LocalDate odometerDate,LocalDate today,String timeZone,List<Entry> history,
                          List<Reminder> reminders,boolean historyHasMore,boolean remindersHaveMore) {}
    private record Context(LocalDate today,String zone) {}
    private record Reading(Integer km,LocalDate day) {}
    public record Pair(UUID ownerId,UUID bikeId) {}
    public record Identity(UUID ownerId,UUID bikeId,String make,String model) {}
    public record Batch(List<Pair> items) {}
    public record Identities(List<Identity> items) {}
    private final JdbcTemplate db;
    public GarageMaintenance(JdbcTemplate db) {this.db=db;}

    private static ResponseStatusException invalid(String message) {return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);}
    private static ResponseStatusException missing() {return new ResponseStatusException(HttpStatus.NOT_FOUND,"Garage record not found.");}
    private static ResponseStatusException conflict(String reason) {return new ResponseStatusException(HttpStatus.CONFLICT,reason);}
    private Context access(UUID owner,UUID bike,boolean lock) {
        return db.query("""
                SELECT (now() AT TIME ZONE coalesce(p.time_zone,'Asia/Kolkata'))::date,coalesce(p.time_zone,'Asia/Kolkata')
                FROM auth_schema.users u JOIN auth_schema.motorcycles b ON b.user_id=u.id
                LEFT JOIN auth_schema.notice_preferences p ON p.user_id=u.id
                WHERE u.id=? AND u.is_active AND b.id=?
                """ +(lock?" FOR KEY SHARE OF u FOR UPDATE OF b":""),
                (r,i)->new Context(r.getObject(1,LocalDate.class),r.getString(2)),owner,bike)
                .stream().findFirst().orElseThrow(GarageMaintenance::missing);
    }
    private static String text(String value,int max,boolean multiline,boolean required) {
        String trimmed=value==null?"":value.strip();
        if(trimmed.isEmpty() && !required) return null;
        if(trimmed.isEmpty() || trimmed.codePointCount(0,trimmed.length())>max || trimmed.codePoints().anyMatch(c->
            Character.isISOControl(c) && !(multiline && (c=='\r' || c=='\n' || c=='\t'))))
            throw invalid("Enter "+(multiline?"a note":"a label")+" of 1 to "+max+" printable characters.");
        return trimmed;
    }
    private static LocalDate date(String input) {
        if(input==null) return null;
        if(!input.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || input.startsWith("0000")) throw invalid("Enter a valid YYYY-MM-DD date.");
        try {return LocalDate.parse(input);} catch(DateTimeParseException e) {throw invalid("Enter a valid YYYY-MM-DD date.");}
    }
    private static Integer km(BigDecimal value) {
        if(value==null) return null;
        if(value.signum()>=0 && value.compareTo(BigDecimal.valueOf(9999999))<=0) {
            try{return value.intValueExact();}catch(ArithmeticException ignored){}
        }
        throw invalid("Enter whole kilometres from 0 to 9999999.");
    }

    private static final String ENTRIES="SELECT id,kind,recorded_on,odometer_km,note FROM auth_schema.garage_history WHERE bike_id=?";
    private static final String REMINDERS="SELECT id,kind,label,due_on,due_km,status FROM auth_schema.garage_reminders WHERE bike_id=?";
    private static Entry entry(ResultSet r,int row) throws SQLException {
        return new Entry(r.getObject(1,UUID.class),r.getString(2),r.getObject(3,LocalDate.class),r.getObject(4,Integer.class),r.getString(5),SOURCE);
    }
    private static Reminder reminder(ResultSet r,int row) throws SQLException {
        return new Reminder(r.getObject(1,UUID.class),r.getString(2),r.getString(3),r.getObject(4,LocalDate.class),r.getObject(5,Integer.class),r.getString(6),SOURCE);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Summary read(UUID owner,UUID bike,int historyPage,int reminderPage) {
        Context local=access(owner,bike,false);
        if(historyPage<0 || reminderPage<0 || historyPage>100000 || reminderPage>100000) throw invalid("Choose a valid page.");
        var entries=db.query(ENTRIES+" ORDER BY recorded_on DESC,entered_at DESC,id DESC LIMIT ? OFFSET ?",
                GarageMaintenance::entry,bike,PAGE_SIZE+1,(long)historyPage*PAGE_SIZE);
        var reminders=db.query(REMINDERS+" ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
                GarageMaintenance::reminder,bike,PAGE_SIZE+1,(long)reminderPage*PAGE_SIZE);
        var last=db.query("""
                SELECT odometer_km,recorded_on FROM auth_schema.garage_history WHERE bike_id=? AND odometer_km IS NOT NULL
                ORDER BY recorded_on DESC,odometer_km DESC LIMIT 1
                """,(r,i)->new Reading(r.getInt(1),r.getObject(2,LocalDate.class)),bike)
                .stream().findFirst().orElse(new Reading(null,null));
        return new Summary(last.km,last.day,local.today,local.zone,entries.subList(0,Math.min(entries.size(),PAGE_SIZE)),
                reminders.subList(0,Math.min(reminders.size(),PAGE_SIZE)),entries.size()>PAGE_SIZE,reminders.size()>PAGE_SIZE);
    }

    @Transactional
    public void record(UUID owner,UUID bike,UUID id,HistoryInput input) {
        Context local=access(owner,bike,true);
        if(input==null || input.kind()==null || !Set.of("ODOMETER","SERVICE").contains(input.kind())) throw invalid("Choose a service or odometer entry.");
        var day=date(input.recordedOn());
        Integer reading=km(input.odometerKm());
        String note=text(input.note(),500,true,input.kind().equals("SERVICE"));
        if(day==null || (reading==null && input.kind().equals("ODOMETER"))) throw invalid("Supply the record date and an odometer reading for a mileage entry.");
        var wanted=new Entry(id,input.kind(),day,reading,note,SOURCE);
        var old=db.query(ENTRIES+" AND id=?",GarageMaintenance::entry,bike,id).stream().findFirst();
        if(old.isPresent()) {
            if(old.get().equals(wanted)) return;
            throw conflict("This entry was already saved with different details.");
        }
        if(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM auth_schema.garage_erased_entries WHERE bike_id=? AND id=?)",
                Boolean.class,bike,id))) throw conflict("This entry was removed. Use a new entry for a correction.");
        if(day.isAfter(local.today)) throw invalid("The recorded date cannot be in the future.");
        if(reading!=null && Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM auth_schema.garage_history WHERE bike_id=? AND
                    ((recorded_on<? AND odometer_km>?) OR (recorded_on>? AND odometer_km<?)))
                """,Boolean.class,bike,day,reading,day,reading))) throw conflict("This reading conflicts with an earlier or later odometer entry.");
        db.update("INSERT INTO auth_schema.garage_history(bike_id,id,kind,recorded_on,odometer_km,note) VALUES(?,?,?,?,?,?)",
                bike,id,wanted.kind,day,reading,note);
        if(reading!=null) deliver(bike);
    }

    @Transactional
    public void removeEntry(UUID owner,UUID bike,UUID id) {
        access(owner,bike,true);
        int removed=db.update("DELETE FROM auth_schema.garage_history WHERE bike_id=? AND id=?",bike,id);
        if(removed>0) {
            db.update("INSERT INTO auth_schema.garage_erased_entries(bike_id,id) VALUES(?,?)",bike,id);
        } else if(!Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM auth_schema.garage_erased_entries WHERE bike_id=? AND id=?)",
                Boolean.class,bike,id))) throw missing();
    }

    @Transactional
    public void schedule(UUID owner,UUID bike,UUID id,ReminderInput input) {
        access(owner,bike,true);
        if(input==null || input.kind()==null || !Set.of("SERVICE","DOCUMENT_EXPIRY").contains(input.kind())) throw invalid("Choose a service or document expiry reminder.");
        String label=text(input.label(),100,false,true);
        var day=date(input.dueOn());
        Integer reading=km(input.dueKm());
        if(day==null && reading==null) throw invalid("Choose a due date or odometer threshold.");
        if(input.kind().equals("DOCUMENT_EXPIRY") && (day==null || reading!=null)) throw invalid("A document expiry needs a date only.");
        var old=db.query(REMINDERS+" AND id=?",GarageMaintenance::reminder,bike,id).stream().findFirst();
        if(old.isPresent()) {
            var r=old.get();
            if(r.kind.equals(input.kind()) && r.label.equals(label) && Objects.equals(r.dueOn,day) && Objects.equals(r.dueKm,reading)) return;
            throw conflict("This reminder was already saved with different details.");
        }
        db.update("INSERT INTO auth_schema.garage_reminders(bike_id,id,kind,label,due_on,due_km) VALUES(?,?,?,?,?,?)",
                bike,id,input.kind(),label,day,reading);
        deliver(bike);
    }

    @Transactional
    public void dismiss(UUID owner,UUID bike,UUID id) {
        access(owner,bike,true);
        if(db.update("UPDATE auth_schema.garage_reminders SET status='DISMISSED' WHERE bike_id=? AND id=?",bike,id)==0) throw missing();
    }

    private void deliver(UUID bike) {
        db.queryForObject("SELECT auth_schema.deliver_garage_reminders(?::uuid)",Integer.class,bike);
    }
    @Scheduled(fixedDelayString="${ridersync.garage.reminder-sweep-ms:60000}",initialDelayString="${ridersync.garage.reminder-sweep-ms:60000}")
    public void deliverDue() {deliver(null);}

    public Identities identities(Batch request) {
        if(request==null || request.items==null || request.items.size()>50 || request.items.stream().anyMatch(
                p->p==null || p.ownerId==null || p.bikeId==null)) throw invalid("Supply up to fifty owner and motorcycle pairs.");
        if(request.items.isEmpty()) return new Identities(List.of());
        String[] owners=request.items.stream().map(p->p.ownerId.toString()).toArray(String[]::new);
        String[] bikes=request.items.stream().map(p->p.bikeId.toString()).toArray(String[]::new);
        return new Identities(db.query("""
                SELECT DISTINCT b.user_id,b.id,b.make,b.model FROM unnest(?::uuid[],?::uuid[]) AS wanted(owner_id,bike_id)
                JOIN auth_schema.motorcycles b ON b.id=wanted.bike_id AND b.user_id=wanted.owner_id
                JOIN auth_schema.users u ON u.id=b.user_id AND u.is_active
                """,(r,i)->new Identity(r.getObject(1,UUID.class),r.getObject(2,UUID.class),r.getString(3),r.getString(4)),
                "{"+String.join(",",owners)+"}","{"+String.join(",",bikes)+"}"));
    }
}
