package com.ridersync.auth.notification;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "notice.transport", havingValue = "shared-db")
public class SharedNoticeImport {
    private final JdbcTemplate db;

    public SharedNoticeImport(JdbcTemplate db) {
        this.db = db;
    }

    @Scheduled(fixedDelayString = "${notice.import.interval-ms:15000}")
    public void importBatch() {
        db.queryForObject("SELECT auth_schema.import_operational_notices()", Integer.class);
    }
}
