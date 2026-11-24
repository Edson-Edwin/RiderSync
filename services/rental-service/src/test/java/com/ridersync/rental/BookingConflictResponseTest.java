package com.ridersync.rental;

import com.ridersync.rental.controller.GlobalExceptionHandler;
import java.sql.SQLException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import static org.junit.jupiter.api.Assertions.*;

class BookingConflictResponseTest {
    @Test
    void exclusionConstraintReportsConflictWithoutLeakingSql() {
        var response = new GlobalExceptionHandler().handleDatabaseConflict(
                new DataIntegrityViolationException("database statement with sensitive details", new SQLException("overlapping reservation", "23P01")));
        assertEquals(409, response.getStatusCode().value());
        assertEquals("This bike is unavailable during the selected interval", response.getBody().get("message"));
    }
}
