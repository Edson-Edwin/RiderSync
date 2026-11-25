package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubLedgerService.*;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ClubLedgerCsvTest {
    @Test void rejectsFractionalPaiseBeforeEnteringLedger() {
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
                ()->ClubLedgerController.minor(new java.math.BigDecimal("12.99")));
        assertEquals(1200L,ClubLedgerController.minor(new java.math.BigDecimal("1200.00")));
    }
    @Test void exportPreservesMinorUnitsAndQuotesSpreadsheetFormulaCells() {
        UUID id=UUID.randomUUID();
        var input=new Ledger(false,List.of(new Renewal(id,"=Formula",LocalDate.of(2027,1,1),12001,null,null)),
            List.of(new Trip(id,"Trip, \"north\"")),List.of(new Expense(UUID.randomUUID(),id," @Formula",103L,id,null,
              List.of(new Share(id,"=Formula",103L)))));
        String csv=ClubLedgerController.toCsv(input);
        assertTrue(csv.contains("\"'=Formula\""));
        assertTrue(csv.contains("\"' @Formula\""));
        assertTrue(csv.contains("\"Trip, \"\"north\"\"\""));
        assertTrue(csv.contains("\"INR\",\"12001\",\"Due\""));
        assertEquals(4,csv.lines().count());
    }
}
