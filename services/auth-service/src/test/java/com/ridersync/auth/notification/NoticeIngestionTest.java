package com.ridersync.auth.notification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.UUID;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

public class NoticeIngestionTest {
    @Test
    @EnabledIfEnvironmentVariable(named="RIDERSYNC_NOTICE_TEST_JDBC_URL",matches=".+")
    public void replaysAndInvalidRecords() throws Exception {
        var db = new JdbcTemplate(new DriverManagerDataSource(System.getenv("RIDERSYNC_NOTICE_TEST_JDBC_URL"),
                System.getenv("PGUSER"), System.getenv("PGPASSWORD")));
        UUID user=UUID.randomUUID(), ride=UUID.randomUUID(), source=UUID.randomUUID();
        var json=new ObjectMapper();
        var consumer=new LifecycleNoticeConsumer(db,json);
        db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?,?,?)",
                user,user+"@example.invalid","test");
        var data=json.createObjectNode().put("kind","RIDE_PROMOTED").put("notice_id",source.toString())
                .put("recipient_id",user.toString()).put("object_type","ride").put("object_id",ride.toString())
                .put("occurred_at",Instant.now().toString()).putNull("scheduled_at");
        try {
            var replay=new ConsumerRecord<>("operational.notice",0,0L,user.toString(),data.toString());
            consumer.onNotice(replay);
            consumer.onNotice(replay);
            assertEquals(1,db.queryForObject("SELECT count(*) FROM auth_schema.operational_notices WHERE recipient_id=?",Integer.class,user));
            var invalid=new ConsumerRecord<>("operational.notice",0,121L,user.toString(),"{");
            consumer.onNotice(invalid);
            consumer.onNotice(invalid);
            data.put("kind","UNKNOWN_KIND");
            consumer.onNotice(new ConsumerRecord<>("operational.notice",0,122L,user.toString(),data.toString()));
            assertEquals(2,db.queryForObject("SELECT count(*) FROM auth_schema.notification_ingest_rejections WHERE source='operational.notice/0' AND source_position IN ('121','122')",Integer.class));
        } finally {
            db.update("DELETE FROM auth_schema.users WHERE id=?",user);
            db.update("DELETE FROM auth_schema.notification_ingest_rejections WHERE source='operational.notice/0' AND source_position IN ('121','122')");
        }
    }
}
