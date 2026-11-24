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
    java.util.List<OutboxEvent> findByOrderByCreatedAtAsc(org.springframework.data.domain.Pageable pageable);

    interface Notice {
        UUID getId();
        UUID getRecipient();
        String getPayload();
    }

    @Query(value = "SELECT id, recipient_id AS recipient, CAST(payload AS text) AS payload FROM rental_schema.operational_outbox ORDER BY created_at,id LIMIT 20", nativeQuery = true)
    java.util.List<Notice> pendingNotices();

    @Transactional
    @Modifying
    @Query(value = "DELETE FROM rental_schema.operational_outbox WHERE id = :id", nativeQuery = true)
    void acknowledgeNotice(@org.springframework.data.repository.query.Param("id") UUID id);
}
