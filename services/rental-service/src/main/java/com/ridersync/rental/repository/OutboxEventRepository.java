package com.ridersync.rental.repository;

import com.ridersync.rental.domain.OutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {
    java.util.List<OutboxEvent> findByOrderByCreatedAtAscIdAsc(org.springframework.data.domain.Pageable pageable);

    @Transactional
    @Modifying
    @Query(value = """
            UPDATE rental_schema.outbox_events SET lease_id = :lease, lease_until = now() + interval '2 minutes'
            WHERE id = :id AND (lease_until IS NULL OR lease_until <= now())
            """, nativeQuery = true)
    int claim(UUID id, UUID lease);

    @Transactional
    @Modifying
    @Query(value = """
            DELETE FROM rental_schema.outbox_events
            WHERE id = :id AND lease_id = :lease
            """, nativeQuery = true)
    int acknowledge(UUID id, UUID lease);

    @Transactional
    @Modifying
    @Query(value = """
            UPDATE rental_schema.outbox_events SET lease_id = NULL, lease_until = NULL
            WHERE id = :id AND lease_id = :lease
            """, nativeQuery = true)
    int release(UUID id, UUID lease);
}
