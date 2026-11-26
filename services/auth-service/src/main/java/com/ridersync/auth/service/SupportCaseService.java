package com.ridersync.auth.service;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SupportCaseService {
    private final JdbcTemplate db;

    public SupportCaseService(JdbcTemplate db) { this.db=db; }

    private static final String ROUTING="""
        CASE category WHEN 'MODERATION' THEN 'TRUST_AND_SAFETY' WHEN 'DISPUTE' THEN 'RENTAL_SUPPORT'
             WHEN 'ACCOUNT_DELETION' THEN 'ACCOUNT_SUPPORT' ELSE 'CUSTOMER_SUPPORT' END AS team,
        CASE WHEN category IN ('MODERATION','DISPUTE') THEN 'HIGH' ELSE 'NORMAL' END AS severity
        """;
    private static final String MEMBER="""
        (r.creator_id=? OR EXISTS(SELECT FROM rides_schema.ride_participants p
          WHERE p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'))
        """;
    private static final String ELIGIBLE="""
        user_id IS DISTINCT FROM staff.id AND reported_user_id IS DISTINCT FROM staff.id
        AND (NOT appealed OR original_reviewer_id IS DISTINCT FROM staff.id)
        """;
    private static final String AVAILABLE="""
        (reviewer_id IS NULL OR NOT EXISTS (SELECT FROM auth_schema.users assigned
            WHERE assigned.id=reviewer_id AND assigned.is_active AND assigned.role='ROLE_ADMIN'))
        """;
    private static final String ACTIVE_STAFF="(SELECT id FROM auth_schema.users WHERE id=? AND is_active AND role='ROLE_ADMIN') staff";
    public record Link(String type,String id,UUID other) {}
    private static ResponseStatusException hidden() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND,"This case or reference is unavailable.");
    }

    public Link verify(UUID actor,String rawType,String rawId,String rawSubject) {
        String type=rawType==null?"":rawType.trim(), id=rawId==null?"":rawId.trim();
        if(type.isEmpty() && id.isEmpty() && (rawSubject==null || rawSubject.isBlank())) return new Link(null,null,null);
        if(!Set.of("RIDE","MESSAGE","BOOKING").contains(type) || id.isBlank() || id.length()>200 || id.indexOf(0)>=0 ||
                (rawSubject!=null && !rawSubject.isBlank() && !type.equals("RIDE")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Choose a valid reference type and ID.");
        // Select only an involved account identifier. Never copy chat bodies, routes or handover evidence.
        List<UUID> peers;
        if(type.equals("BOOKING")) {
            installed("rental_schema.bookings","rental_schema.rental_listings");
            peers=db.queryForList("""
                SELECT CASE WHEN b.renter_user_id=? THEN l.owner_user_id ELSE b.renter_user_id END
                FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
                WHERE b.id=? AND ? IN (b.renter_user_id,l.owner_user_id)
                """,UUID.class,actor,uuid(id),actor);
        } else if(type.equals("MESSAGE")) {
            installed("chat_schema.messages","chat_schema.cleared_chats","rides_schema.rides","rides_schema.ride_participants");
            peers=db.query("""
                SELECT m.sender_id FROM chat_schema.messages m JOIN rides_schema.rides r ON r.id::text=m.ride_id
                WHERE m.id=? AND m.sequence>coalesce((SELECT through_sequence FROM chat_schema.cleared_chats c
                  WHERE c.ride_id=m.ride_id AND c.user_id=?),0) AND
                """+MEMBER,(rs,n)->uuid(rs.getString(1)),id,actor.toString(),actor,actor);
        } else {
            installed("rides_schema.rides","rides_schema.ride_participants");
            UUID subject=(rawSubject==null||rawSubject.isBlank())?null:uuid(rawSubject);
            UUID ride=uuid(id);
            peers=db.queryForList("SELECT COALESCE(?::uuid,r.creator_id) FROM rides_schema.rides r WHERE r.id=? AND "+
                    MEMBER+" AND (?::uuid IS NULL OR "+MEMBER+")",UUID.class,subject,ride,actor,actor,subject,subject,subject);
        }
        if(peers.isEmpty()) throw hidden();
        UUID other=peers.getFirst();
        return new Link(type,type.equals("MESSAGE")?id:uuid(id).toString(),actor.equals(other)?null:other);
    }
    private void installed(String... names) {
        for(String name:names) if(!Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass(?) IS NOT NULL",Boolean.class,name)))
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"Reference verification is unavailable. You can submit a report without linking evidence.");
    }
    private static UUID uuid(String text) {
        try { UUID id=UUID.fromString(text); if(!id.toString().equalsIgnoreCase(text)) throw hidden(); return id; }
        catch(IllegalArgumentException invalid) { throw hidden(); }
    }

    public List<Map<String,Object>> own(UUID user) {
        return db.queryForList("SELECT id,category,subject,reference,reference_type,reference_id,description,status,resolution,"+
                "appealed,appeal_reason,original_outcome,original_resolution,revision,created_at,updated_at,"+ROUTING+
                " FROM auth_schema.support_cases WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100",user);
    }
    @Transactional
    public Object queue(UUID actor,String status,int page,boolean paginate) {
        if(!Set.of("OPEN","IN_REVIEW","RESOLVED","REJECTED").contains(status)||page<0||page>100000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        // Exclude conflicts from the count as well as the results. Queue triage never reveals who filed a report.
        String from=" FROM auth_schema.support_cases CROSS JOIN "+ACTIVE_STAFF+" WHERE status=? AND "+ELIGIBLE;
        String privateFields="subject,reference,description,resolution,reference_type,reference_id,appeal_reason,original_resolution,original_outcome";
        var fields=java.util.Arrays.stream(privateFields.split(","))
                .map(field->"CASE WHEN reviewer_id=staff.id THEN "+field+" END AS "+field)
                .collect(java.util.stream.Collectors.joining(","));
        var rows=db.queryForList("SELECT support_cases.id,category,status,appealed,revision,created_at,updated_at,"+ROUTING+
                ",coalesce(reviewer_id=staff.id,false) AS claimed_by_me,(status IN ('OPEN','IN_REVIEW') AND "+AVAILABLE+") AS claimable,"+
                fields+from+" ORDER BY (category IN ('MODERATION','DISPUTE')) DESC,created_at,support_cases.id LIMIT 25 OFFSET ?",actor,status,page*25);
        // Audit only records for which this reviewer received private fields.
        var disclosed = rows.stream().filter(row -> Boolean.TRUE.equals(row.get("claimed_by_me")))
                .map(row -> (UUID) row.get("id")).toList();
        if (!disclosed.isEmpty()) {
            db.batchUpdate("""
                    INSERT INTO auth_schema.audit_log(id, actor_id, action, target_id)
                    VALUES(gen_random_uuid(), ?, 'CASE_VIEWED', ?)
                    """, disclosed, 25, (statement, id) -> {
                statement.setObject(1, actor);
                statement.setString(2, id.toString());
            });
        }
        if(!paginate) return rows;
        long total=db.queryForObject("SELECT count(*)"+from,Long.class,actor,status);
        return Map.of("items",rows,"page_count",(total+24)/25);
    }
    @org.springframework.scheduling.annotation.Scheduled(fixedDelayString = "PT1H", initialDelayString = "PT1H")
    public void purgeAccessHistory() {
        db.queryForObject("SELECT auth_schema.purge_expired_case_views()", Long.class);
    }

    @Transactional
    public boolean claim(UUID actor,UUID id) {
        int changed=db.update("UPDATE auth_schema.support_cases SET reviewer_id=staff.id,status='IN_REVIEW',revision=revision+1,updated_at=now()"+
                " FROM "+ACTIVE_STAFF+" WHERE support_cases.id=? AND status IN ('OPEN','IN_REVIEW') AND "+ELIGIBLE+" AND "+
                AVAILABLE,actor,id);
        if(changed!=1 && !Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM auth_schema.support_cases CROSS JOIN "+
                ACTIVE_STAFF+" WHERE support_cases.id=? AND reviewer_id=staff.id AND status='IN_REVIEW' AND "+ELIGIBLE+")",Boolean.class,actor,id))) throw hidden();
        return changed==1;
    }
    @Transactional
    public void update(UUID actor,UUID id,String status,String note,Long revision) {
        if(status==null || !Set.of("OPEN","IN_REVIEW","RESOLVED","REJECTED").contains(status)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        // Older clients start work by marking IN_REVIEW. Their request also claims the case atomically.
        if(status.equals("IN_REVIEW") && revision==null) claim(actor,id);
        int changed=db.update("""
            UPDATE auth_schema.support_cases SET status=?,resolution=?,revision=revision+1,updated_at=now(),
              reviewer_id=CASE WHEN ?='OPEN' THEN NULL ELSE staff.id END,
              original_reviewer_id=CASE WHEN NOT appealed AND ? IN ('RESOLVED','REJECTED') THEN staff.id ELSE original_reviewer_id END
            FROM """+" "+ACTIVE_STAFF+" WHERE support_cases.id=? AND reviewer_id=staff.id AND status='IN_REVIEW' AND "+ELIGIBLE+
                  " AND (?::bigint IS NULL OR revision=?)",status,note,status,status,actor,id,revision,revision);
        if(changed!=1) throw new ResponseStatusException(HttpStatus.CONFLICT,"Reload your assigned case before updating it.");
    }
    @Transactional
    public void appeal(UUID actor,UUID id,String reason) {
        if(db.update("""
            UPDATE auth_schema.support_cases SET appealed=true,appeal_reason=?,original_resolution=resolution,original_outcome=status,
              resolution='',status='OPEN',reviewer_id=NULL,revision=revision+1,updated_at=now()
            WHERE id=? AND user_id=? AND NOT appealed AND status IN ('RESOLVED','REJECTED')
            """,reason,id,actor)!=1) throw hidden();
    }
}
