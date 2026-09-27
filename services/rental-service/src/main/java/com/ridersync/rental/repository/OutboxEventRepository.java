package com.ridersync.rental.repository;

import com.ridersync.rental.domain.OutboxEvent;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {

    /**
     * Load at most {@code pageable.getPageSize()} unpublished outbox events.
     * This replaces the unbounded findAll() call in OutboxScheduler which could
     * lock all rows in the table and load an unlimited amount of data into heap.
     */
    List<OutboxEvent> findAll(Pageable pageable);
}
