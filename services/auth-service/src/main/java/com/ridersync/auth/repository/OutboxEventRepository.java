package com.ridersync.auth.repository;

import com.ridersync.auth.domain.OutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {
    List<OutboxEvent> findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc();
    List<OutboxEvent> findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAscIdAsc(List<String> topics);
    List<OutboxEvent> findByPublishedFalseAndErrorCountLessThanOrderByCreatedAtAsc(int maxErrors);
    List<OutboxEvent> findByPublishedFalseAndErrorCountGreaterThanEqual(int maxErrors);

    @Transactional
    @Modifying
    @Query(value = """
            UPDATE auth_schema.outbox_events SET lease_id = :lease, lease_until = now() + interval '2 minutes'
            WHERE id = :id AND published = false AND (lease_until IS NULL OR lease_until <= now())
            """, nativeQuery = true)
    int claim(UUID id, UUID lease);

    @Transactional
    @Modifying
    @Query(value = """
            UPDATE auth_schema.outbox_events SET published = true, lease_id = NULL, lease_until = NULL
            WHERE id = :id AND lease_id = :lease
            """, nativeQuery = true)
    int acknowledge(UUID id, UUID lease);

    @Transactional
    @Modifying
    @Query(value = """
            UPDATE auth_schema.outbox_events SET error_count = coalesce(error_count, 0) + 1, last_error = :error, lease_id = NULL, lease_until = NULL
            WHERE id = :id AND lease_id = :lease
            """, nativeQuery = true)
    int release(UUID id, UUID lease, String error);
}
