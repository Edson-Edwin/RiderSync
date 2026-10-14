package com.ridersync.auth.repository;

import com.ridersync.auth.domain.OutboxEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.UUID;

@Repository
public interface OutboxEventRepository extends JpaRepository<OutboxEvent, UUID> {
    List<OutboxEvent> findTop50ByPublishedFalseOrderByCreatedAtAsc();
    List<OutboxEvent> findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(List<String> topics);
    List<OutboxEvent> findByPublishedFalseAndErrorCountLessThanOrderByCreatedAtAsc(int maxErrors);
    List<OutboxEvent> findByPublishedFalseAndErrorCountGreaterThanEqual(int maxErrors);
}
