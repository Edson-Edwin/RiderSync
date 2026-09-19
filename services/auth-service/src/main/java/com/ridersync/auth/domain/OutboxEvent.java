package com.ridersync.auth.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "outbox_events", schema = "auth_schema")
public class OutboxEvent {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(nullable = false)
    private String topic;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String payload;

    @Column(nullable = false)
    private Boolean published = false;

    @Column(name = "error_count")
    private Integer errorCount = 0;

    @Column(name = "last_error", columnDefinition = "TEXT")
    private String lastError;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    public OutboxEvent() {}

    public OutboxEvent(String topic, String payload) {
        this.topic = topic;
        this.payload = payload;
        this.published = false;
    }

    public UUID getId() { return id; }
    public String getTopic() { return topic; }
    public String getPayload() { return payload; }
    public Boolean getPublished() { return published; }
    public ZonedDateTime getCreatedAt() { return createdAt; }
    public Integer getErrorCount() { return errorCount; }
    public String getLastError() { return lastError; }

    public void setPublished(Boolean published) { this.published = published; }
    public void setErrorCount(Integer errorCount) { this.errorCount = errorCount; }
    public void setLastError(String lastError) { this.lastError = lastError; }
    
    public void incrementErrorCount(String errorMessage) {
        this.errorCount = (this.errorCount == null ? 0 : this.errorCount) + 1;
        this.lastError = errorMessage;
    }
}
