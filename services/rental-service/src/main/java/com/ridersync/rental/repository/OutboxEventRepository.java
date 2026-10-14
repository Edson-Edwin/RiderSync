package com.ridersync.rental.repository;

import com.ridersync.rental.domain.OutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {
    java.util.List<OutboxEvent> findByOrderByCreatedAtAsc(org.springframework.data.domain.Pageable pageable);
}
