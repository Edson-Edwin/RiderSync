package com.ridersync.auth.notification;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.UUID;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.stereotype.Component;
import org.springframework.util.backoff.FixedBackOff;

@Component
@ConditionalOnProperty(name = "notice.transport", havingValue = "kafka", matchIfMissing = true)
public class LifecycleNoticeConsumer {
    private final JdbcTemplate db;
    private final ObjectMapper json;

    public LifecycleNoticeConsumer(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    // Database outages keep the offset pending. Replays use the source notice ID.
    @Bean
    public static CommonErrorHandler noticeConsumerErrors() {
        return new DefaultErrorHandler(new FixedBackOff(5000, FixedBackOff.UNLIMITED_ATTEMPTS));
    }

    @KafkaListener(topics = "operational.notice", groupId = "auth-operational-notices-v1")
    public void onNotice(ConsumerRecord<String, String> record) {
        try {
            if (record.value() == null || record.value().length() > 8192) {
                throw new IllegalArgumentException("Invalid record size");
            }
            JsonNode data = json.readTree(record.value());
            db.queryForObject("SELECT auth_schema.record_operational_notice(?,?,?,?,?,?,?)",
                    Object.class, id(data,"notice_id"), id(data,"recipient_id"), text(data,"kind"),
                    text(data,"object_type"), id(data,"object_id"), time(data,"occurred_at"),
                    data.hasNonNull("scheduled_at") ? time(data,"scheduled_at") : null);
        } catch (JsonProcessingException | IllegalArgumentException | DateTimeParseException e) {
            reject(record, "invalid_record");
        } catch (DataAccessException e) {
            if (e.getMostSpecificCause() instanceof SQLException sql &&
                    ("22023".equals(sql.getSQLState()) || "23514".equals(sql.getSQLState()))) {
                reject(record, "unsupported_transition");
            } else {
                throw e;
            }
        }
    }

    private static String text(JsonNode data, String key) {
        if (data == null || !data.path(key).isTextual() || data.get(key).textValue().isBlank()) {
            throw new IllegalArgumentException("Missing field");
        }
        return data.get(key).textValue();
    }

    private static UUID id(JsonNode data, String key) {
        String raw = text(data, key);
        UUID id = UUID.fromString(raw);
        if (!id.toString().equalsIgnoreCase(raw) || (id.getMostSignificantBits()==0 && id.getLeastSignificantBits()==0)) {
            throw new IllegalArgumentException("Invalid identifier");
        }
        return id;
    }

    private static OffsetDateTime time(JsonNode data, String key) {
        return OffsetDateTime.parse(text(data, key));
    }

    private void reject(ConsumerRecord<String,String> record, String reason) {
        db.update("""
                INSERT INTO auth_schema.notification_ingest_rejections(source,source_position,reason)
                VALUES(?,?,?) ON CONFLICT DO NOTHING
                """, record.topic()+"/"+record.partition(), Long.toString(record.offset()), reason);
    }
}
