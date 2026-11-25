package com.ridersync.rides.service;

import com.ridersync.rides.client.AuthServiceClient;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubService {
    private static final int PAGE=25;
    private final JdbcTemplate db;
    private final AuthServiceClient directory;
    private final TransactionTemplate tx;

    public ClubService(JdbcTemplate db,AuthServiceClient directory,PlatformTransactionManager manager) {
        this.db=db; this.directory=directory; this.tx=new TransactionTemplate(manager);
    }

    public enum Duty { MEMBERSHIP, ROUTES, VOLUNTEERS, TREASURER }

    public record Card(UUID id,String name,String myStatus,String myRole) {}
    public record Directory(List<Card> clubs,boolean hasMore) {}
    public record Member(UUID userId,String displayName,String role,String status) {}
    public record Notice(long id,String kind,String message,Instant createdAt) {}
    public record Detail(UUID id,String name,String myStatus,String myRole,String notificationFrequency,List<Member> members,List<Notice> notices,
                         boolean myOwnershipOffer,boolean transferPending,UUID transferOfferedTo,List<Duty> myDuties) {}
    private record State(UUID id,String name,String status,String role,String frequency) {
        boolean accepted() { return "ACCEPTED".equals(status); }
        boolean manager() { return accepted() && ("OWNER".equals(role) || "ORGANIZER".equals(role)); }
    }

    public Directory list(UUID actor,String query,int page,boolean mine) {
        if(mine) identity(actor);
        String search=query==null?"":query.strip();
        if(search.length()>100 || page<0 || page>100000) throw bad("Invalid club search or page.");
        var rows=db.query("""
                SELECT c.id,c.name,COALESCE(m.status,'NONE'),CASE WHEN m.status='ACCEPTED' THEN m.role END
                FROM rides_schema.clubs c LEFT JOIN rides_schema.club_members m ON m.club_id=c.id AND m.user_id=?
                WHERE strpos(lower(c.name),lower(?))>0 AND (NOT ? OR m.status IN ('ACCEPTED','INVITED','REQUESTED'))
                ORDER BY lower(c.name),c.id LIMIT ? OFFSET ?
                """,(rs,n)->new Card(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4)),
                actor,search,mine,PAGE+1,(long)page*PAGE);
        return new Directory(rows.subList(0,Math.min(PAGE,rows.size())),rows.size()>PAGE);
    }

    @Transactional
    public Detail create(UUID actor,UUID requestId,String rawName) {
        fenceAccounts(actor);
        String display=identity(actor);
        String name=rawName==null?"":rawName.strip();
        if(requestId==null || name.length()<2 || name.length()>80 || name.chars().anyMatch(Character::isISOControl))
            throw bad("Provide a request ID and a club name of 2–80 characters.");
        var created=db.queryForList("""
                INSERT INTO rides_schema.clubs(name,owner_id,created_by,request_id) VALUES(?,?,?,?)
                ON CONFLICT DO NOTHING RETURNING id
                """,UUID.class,name,actor,actor,requestId);
        UUID club;
        if(created.isEmpty()) {
            var previous=db.queryForList("SELECT id FROM rides_schema.clubs WHERE created_by=? AND request_id=? AND name=?",UUID.class,actor,requestId,name);
            if(previous.isEmpty()) throw conflict("Choose another club name or refresh your request.");
            club=previous.get(0);
        } else {
            club=created.get(0);
            insertMember(club,actor,display,"ACCEPTED","OWNER");
        }
        return view(state(club,actor,false),actor);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Detail detail(UUID club,UUID actor) {
        identity(actor);
        return view(state(club,actor,false),actor);
    }

    /** For recurring plans. Call from the caller's transaction when locking. */
    public void requireMember(UUID club,UUID actor,boolean lock) {
        if(lock) fenceAccounts(actor);
        identity(actor);
        if(!state(club,actor,lock).accepted()) throw forbidden();
    }
    public void requireOrganizer(UUID club,UUID actor,boolean lock) {
        if(lock) fenceAccounts(actor);
        identity(actor);
        if(!state(club,actor,lock).manager()) throw forbidden();
    }

    public void requireOwner(UUID club, UUID actor, boolean lock) {
        if (lock) fenceAccounts(actor);
        identity(actor);
        var member = state(club, actor, lock);
        if (!member.accepted() || !"OWNER".equals(member.role())) throw forbidden();
    }

    record Access(String role,List<Duty> duties) {}
    Access access(UUID club,UUID actor) {
        identity(actor);
        var state=state(club,actor,false);
        if (!state.accepted()) throw forbidden();
        return new Access(state.role(),effectiveDuties(state,actor));
    }

    public boolean hasDuty(UUID club,UUID actor,Duty duty) {
        identity(actor);
        return effectiveDuties(state(club,actor,false),actor).contains(duty);
    }

    public void requireDuty(UUID club,UUID actor,Duty duty,boolean lock) {
        if (lock) fenceAccounts(actor);
        identity(actor);
        if (!effectiveDuties(state(club,actor,lock),actor).contains(duty)) throw forbidden();
    }

    private List<Duty> effectiveDuties(State member,UUID actor) {
        if (!member.accepted()) return List.of();
        if ("OWNER".equals(member.role())) return List.of(Duty.values());
        var duties = java.util.EnumSet.noneOf(Duty.class);
        if (member.manager()) duties.addAll(List.of(Duty.MEMBERSHIP,Duty.ROUTES,Duty.VOLUNTEERS));
        duties.addAll(db.query("""
                SELECT duty FROM rides_schema.club_duties WHERE club_id=? AND user_id=?
                  AND (expires_at IS NULL OR expires_at > clock_timestamp())
                """,(rs,n)->Duty.valueOf(rs.getString(1)),member.id(),actor));
        return List.copyOf(duties);
    }

    void auditRole(UUID club,UUID actor,UUID target,String action,String duty,Instant expires) {
        db.update("""
                INSERT INTO rides_schema.club_role_audit(club_id,actor_id,target_id,action,duty,expires_at)
                VALUES(?,?,?,?,?,?)
                """,club,actor,target,action,duty,expires==null?null:java.sql.Timestamp.from(expires));
    }

    private void auditDeparture(UUID club,UUID actor,UUID target,State member) {
        if ("ORGANIZER".equals(member.role())) auditRole(club,actor,target,"ENDED","ORGANIZER",null);
        db.update("""
                INSERT INTO rides_schema.club_role_audit(club_id,actor_id,target_id,action,duty)
                SELECT club_id,?,user_id,'ENDED',duty FROM rides_schema.club_duties
                WHERE club_id=? AND user_id=? AND (expires_at IS NULL OR expires_at>clock_timestamp())
                """,actor,club,target);
    }

    @Transactional
    public Detail membership(UUID club,UUID actor,String action) {
        fenceAccounts(actor);
        String display=identity(actor);
        var before=state(club,actor,true);
        switch(action) {
            case "request" -> {
                if ("REQUESTED".equals(before.status())) return view(before,actor);
                if (!"NONE".equals(before.status())) throw conflict("Your current club membership cannot request admission.");
                insertMember(club,actor,display,"REQUESTED","MEMBER");
            }
            case "accept" -> {
                if(before.accepted()) return view(before,actor);
                if(!"INVITED".equals(before.status())) throw conflict("A current invitation is required.");
                accept(club,actor);
                activity(club,actor,"MEMBER_JOINED","A rider joined the club.");
            }
            case "decline","withdraw" -> {
                if("NONE".equals(before.status())) return view(before,actor);
                String expected="decline".equals(action)?"INVITED":"REQUESTED";
                if(!expected.equals(before.status())) throw conflict("This invitation or join request changed.");
                deleteMember(club,actor);
            }
            case "leave" -> {
                if(!before.accepted()) throw conflict("You are not an accepted club member.");
                if("OWNER".equals(before.role())) throw conflict("Transfer ownership before leaving, or dissolve a club with no other accepted riders.");
                auditDeparture(club,actor,actor,before);
                deleteMember(club,actor);
                activity(club,actor,"MEMBER_LEFT","A rider left the club.");
            }
            case "accept-transfer","decline-transfer" -> {
                if(!before.accepted()) throw forbidden();
                var senders=db.queryForList("""
                        SELECT o.offered_by FROM rides_schema.club_transfer_offers o JOIN rides_schema.clubs c
                        ON c.id=o.club_id AND c.owner_id=o.offered_by WHERE o.club_id=? AND o.target_id=?
                        """,UUID.class,club,actor);
                if(senders.isEmpty()) throw conflict("No current ownership offer is addressed to you.");
                db.update("DELETE FROM rides_schema.club_transfer_offers WHERE club_id=?",club);
                if("accept-transfer".equals(action)) {
                    role(club,senders.get(0),"ORGANIZER");
                    role(club,actor,"OWNER");
                    auditRole(club,actor,actor,"ACCEPTED_TRANSFER","OWNER",null);
                    auditRole(club,actor,senders.get(0),"TRANSFERRED","ORGANIZER",null);
                    db.update("UPDATE rides_schema.clubs SET owner_id=? WHERE id=?",actor,club);
                    activity(club,actor,"OWNERSHIP_TRANSFERRED","A rider accepted club ownership.");
                }
            }
            case "cancel-transfer" -> {
                if(!"OWNER".equals(before.role())) throw forbidden();
                db.update("DELETE FROM rides_schema.club_transfer_offers WHERE club_id=? AND offered_by=?",club,actor);
            }
            case "dissolve" -> {
                if(!"OWNER".equals(before.role())) throw forbidden();
                if(Boolean.TRUE.equals(db.queryForObject("""
                        SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND user_id<>? AND status='ACCEPTED')
                        """,Boolean.class,club,actor))) throw conflict("Transfer ownership to an accepted member before leaving.");
                db.update("DELETE FROM rides_schema.clubs WHERE id=?",club);
                return new Detail(club,before.name(),"NONE",null,null,List.of(),List.of(),false,false,null,List.of());
            }
            default -> throw bad("Unknown membership action.");
        }
        return view(state(club,actor,false),actor);
    }

    public Detail invite(UUID club,UUID actor,String rawEmail) {
        tx.executeWithoutResult(s->requireOrganizer(club,actor,false));
        String email=rawEmail==null?"":rawEmail.strip();
        if(email.length()>254 || !email.contains("@")) throw bad("Unable to invite that account.");
        // Never hold the club row while requesting account verification.
        Map<String,Object> account=directory.getUserByEmail(email);
        var target=verifiedId(account);
        if(target==null || !email.equals(account.get("email")) || target.equals(actor)) throw bad("Unable to invite that account.");
        String display=displayName(account.get("full_name"));
        return tx.execute(s->{
            fenceAccounts(actor,target);
            requireOrganizer(club,actor,true);
            if (sharedAccounts() && !Boolean.TRUE.equals(db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM auth_schema.users WHERE id=? AND email=? AND is_active AND is_verified)",
                    Boolean.class,target,email))) throw bad("Unable to invite that account.");
            var before=state(club,target,false);
            if("INVITED".equals(before.status())) return view(state(club,actor,false),actor);
            if(!Set.of("NONE","REMOVED").contains(before.status())) throw conflict("This rider is already a member or has a join request.");
            if("REMOVED".equals(before.status())) deleteMember(club,target);
            insertMember(club,target,display,"INVITED","MEMBER");
            return view(state(club,actor,false),actor);
        });
    }

    @Transactional
    public Detail moderate(UUID club,UUID actor,UUID target,String action) {
        fenceAccounts(actor,target);
        identity(actor);
        var manager=state(club,actor,true);
        boolean requests = ("approve".equals(action) || "reject".equals(action))
                && effectiveDuties(manager,actor).contains(Duty.MEMBERSHIP);
        if ((!manager.manager() && !requests) || actor.equals(target)) throw forbidden();
        var member=state(club,target,false);
        boolean owner="OWNER".equals(manager.role());
        if("OWNER".equals(member.role()) || ("ORGANIZER".equals(member.role()) && !owner)) throw forbidden();
        switch(action) {
            case "approve","reject" -> {
                if(!"REQUESTED".equals(member.status())) throw conflict("This join request changed.");
                if("approve".equals(action)) {
                    accept(club,target);
                    activity(club,actor,"MEMBER_JOINED","A rider joined the club.");
                } else deleteMember(club,target);
            }
            case "remove" -> {
                if(!member.accepted() && !"INVITED".equals(member.status())) throw conflict("This rider is not a member or invitee.");
                if (member.accepted()) auditDeparture(club,actor,target,member);
                db.update("DELETE FROM rides_schema.club_transfer_offers WHERE club_id=? AND target_id=?",club,target);
                db.update("DELETE FROM rides_schema.club_notices WHERE club_id=? AND user_id=?",club,target);
                db.update("""
                        UPDATE rides_schema.club_members SET status='REMOVED',role='MEMBER',joined_at=NULL,notification_frequency='ALL',updated_at=clock_timestamp()
                        WHERE club_id=? AND user_id=?
                        """,club,target);
                if(member.accepted()) activity(club,actor,"MEMBER_REMOVED","A rider was removed from the club.");
            }
            case "promote","demote","transfer" -> {
                if(!owner) throw forbidden();
                if(!member.accepted()) throw conflict("Choose an accepted club member.");
                if("transfer".equals(action)) {
                    db.update("""
                            INSERT INTO rides_schema.club_transfer_offers(club_id,offered_by,target_id) VALUES(?,?,?)
                            ON CONFLICT(club_id) DO UPDATE SET offered_by=EXCLUDED.offered_by,target_id=EXCLUDED.target_id
                            """,club,actor,target);
                } else {
                    String role="promote".equals(action)?"ORGANIZER":"MEMBER";
                    if(!role.equals(member.role())) {
                        role(club,target,role);
                        auditRole(club,actor,target,"ROLE_CHANGED",role,null);
                        activity(club,actor,"ORGANIZERS_CHANGED","The club organizer team changed.");
                    }
                }
            }
            default -> throw bad("Unknown moderation action.");
        }
        return view(state(club,actor,false),actor);
    }

    @Transactional
    public Detail preferences(UUID club,UUID actor,String frequency) {
        requireMember(club,actor,true);
        if(frequency==null || !Set.of("ALL","DAILY","MUTED").contains(frequency)) throw bad("Choose all notices, a daily digest or muted.");
        db.update("UPDATE rides_schema.club_members SET notification_frequency=?,updated_at=clock_timestamp() WHERE club_id=? AND user_id=?",
                frequency,club,actor);
        return view(state(club,actor,false),actor);
    }

    private State state(UUID club,UUID user,boolean lock) {
        if(lock) db.queryForList("SELECT id FROM rides_schema.clubs WHERE id=? FOR UPDATE",UUID.class,club);
        return db.query("""
                SELECT c.id,c.name,COALESCE(m.status,'NONE'),m.role,m.notification_frequency FROM rides_schema.clubs c
                LEFT JOIN rides_schema.club_members m ON m.club_id=c.id AND m.user_id=? WHERE c.id=?
                """,(rs,n)->new State(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5)),
                user,club).stream().findFirst().orElseThrow(()->new ResponseStatusException(NOT_FOUND,"Club not found."));
    }
    private Detail view(State state,UUID actor) {
        if(!state.accepted()) return new Detail(state.id(),state.name(),state.status(),null,null,List.of(),List.of(),false,false,null,List.of());
        var duties=effectiveDuties(state,actor);
        var members=db.query("""
                SELECT user_id,display_name,role,status FROM rides_schema.club_members WHERE club_id=?
                AND (status='ACCEPTED' OR (? AND status='INVITED') OR (? AND status='REQUESTED'))
                ORDER BY CASE role WHEN 'OWNER' THEN 0 WHEN 'ORGANIZER' THEN 1 ELSE 2 END,lower(display_name),user_id
                """,(rs,n)->new Member(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getString(4)),state.id(),state.manager(),duties.contains(Duty.MEMBERSHIP));
        var notices=db.query("""
                WITH inbox AS (
                  SELECT a.*,n.frequency,(a.created_at AT TIME ZONE 'Asia/Kolkata')::date AS local_day
                  FROM rides_schema.club_notices n JOIN rides_schema.club_activity a ON a.id=n.activity_id
                  WHERE n.club_id=? AND n.user_id=?
                ), visible AS (
                  SELECT id,kind,message,created_at FROM inbox WHERE frequency='ALL'
                  UNION ALL
                  SELECT max(id),'DAILY_DIGEST',count(*)::text||' club updates on '||local_day::text||'. Latest: '||
                         (array_agg(message ORDER BY id DESC))[1],
                         (local_day+1)::timestamp AT TIME ZONE 'Asia/Kolkata' FROM inbox
                  WHERE frequency='DAILY' AND local_day<(clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date GROUP BY local_day
                ) SELECT id,kind,message,created_at FROM visible ORDER BY created_at DESC,id DESC LIMIT 30
                """,(rs,n)->new Notice(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getTimestamp(4).toInstant()),state.id(),actor);
        var offers=db.queryForList("""
                SELECT target_id FROM rides_schema.club_transfer_offers WHERE club_id=? AND (offered_by=? OR target_id=?)
                """,UUID.class,state.id(),actor,actor);
        UUID target=offers.isEmpty()?null:offers.get(0);
        boolean ownerPending="OWNER".equals(state.role()) && target!=null;
        return new Detail(state.id(),state.name(),state.status(),state.role(),state.frequency(),members,notices,
                actor.equals(target),ownerPending,ownerPending?target:null,duties);
    }

    private boolean sharedAccounts() {
        return Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class));
    }

    // Some installations migrate rides before auth, so cross-schema FKs may
    // be absent. Match PlatformAccountDeletion's transaction lock before a
    // club mutation to prevent resurrection after its cleanup has committed.
    void fenceAccounts(UUID... ids) {
        java.util.Arrays.stream(ids).filter(Objects::nonNull).distinct().sorted()
                .forEach(id -> db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                        Object.class,"account-deletion:"+id));
    }

    private String identity(UUID actor) {
        if(actor==null) throw new ResponseStatusException(UNAUTHORIZED,"Sign in to use clubs.");
        if(sharedAccounts()) {
            var names=db.queryForList("SELECT COALESCE(full_name,'Rider') FROM auth_schema.users WHERE id=? AND is_active AND is_verified",String.class,actor);
            if(!names.isEmpty()) return displayName(names.get(0));
        } else {
            var profiles=directory.getUsersBatch(List.of(actor));
            if(profiles!=null) for(var profile:profiles) if(actor.equals(verifiedId(profile))) return displayName(profile.get("full_name"));
        }
        throw new ResponseStatusException(FORBIDDEN,"A verified active account is required.");
    }
    private static UUID verifiedId(Map<String,Object> account) {
        if(account==null || !Boolean.TRUE.equals(account.get("is_active")) || !Boolean.TRUE.equals(account.get("is_verified"))) return null;
        try { return UUID.fromString(Objects.toString(account.get("id"),"")); } catch(IllegalArgumentException e) {return null;}
    }
    private static String displayName(Object raw) {
        String text=Objects.toString(raw,"Rider").strip();
        return text.isEmpty()?"Rider":text.substring(0,Math.min(text.length(),120));
    }
    private void insertMember(UUID club,UUID user,String name,String status,String role) {
        db.update("""
                INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status,role,joined_at)
                VALUES(?,?,?,?,?,CASE WHEN ?='ACCEPTED' THEN clock_timestamp() END)
                """,club,user,name,status,role,status);
    }
    private void accept(UUID club,UUID user) {
        db.update("UPDATE rides_schema.club_members SET status='ACCEPTED',joined_at=clock_timestamp(),updated_at=clock_timestamp() WHERE club_id=? AND user_id=?",club,user);
    }
    private void role(UUID club,UUID user,String role) {
        db.update("UPDATE rides_schema.club_members SET role=?,updated_at=clock_timestamp() WHERE club_id=? AND user_id=?",role,club,user);
    }
    private void deleteMember(UUID club,UUID user) {
        db.update("DELETE FROM rides_schema.club_members WHERE club_id=? AND user_id=?",club,user);
    }
    void activity(UUID club,UUID actor,String kind,String message) {
        db.queryForObject("SELECT rides_schema.add_club_activity(?,?,?,?)",Long.class,club,actor,kind,message);
    }
    private static ResponseStatusException forbidden(){return new ResponseStatusException(FORBIDDEN,"This action requires an authorized club member.");}
    private static ResponseStatusException conflict(String message){return new ResponseStatusException(CONFLICT,message);}
    private static ResponseStatusException bad(String message){return new ResponseStatusException(BAD_REQUEST,message);}
}
