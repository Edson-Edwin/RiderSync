package com.ridersync.auth.repository;

import com.ridersync.auth.domain.OutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {
    @org.springframework.transaction.annotation.Transactional
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value="""
        UPDATE auth_schema.outbox_events SET published=true,payload='{}',last_error=NULL
        WHERE NOT published AND ((topic='otp.requested' AND created_at<=now()-interval '10 minutes')
              OR (topic='password.reset.requested' AND created_at<=now()-interval '1 hour'))
        """,nativeQuery=true)
    int discardExpiredCredentials();

    List<OutboxEvent> findTop50ByPublishedFalseOrderByCreatedAtAsc();
    List<OutboxEvent> findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(List<String> topics);
    List<OutboxEvent> findByPublishedFalseAndErrorCountLessThanOrderByCreatedAtAsc(int maxErrors);
    List<OutboxEvent> findByPublishedFalseAndErrorCountGreaterThanEqual(int maxErrors);
}
