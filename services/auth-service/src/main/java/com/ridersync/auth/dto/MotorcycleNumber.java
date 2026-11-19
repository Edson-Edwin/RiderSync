package com.ridersync.auth.dto;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Year;
import java.time.ZoneOffset;
import java.util.function.IntSupplier;

public enum MotorcycleNumber {
    YEAR("year", 1885, () -> Year.now(ZoneOffset.UTC).getValue() + 1),
    ENGINE_CC("engine_cc", 1, () -> 10000);

    private final String field;
    private final int min;
    private final IntSupplier max;

    MotorcycleNumber(String field, int min, IntSupplier max) {
        this.field = field;
        this.min = min;
        this.max = max;
    }

    Integer read(JsonNode value) {
        if (value == null || value.isNull()) return null;
        if (value.isIntegralNumber() && value.canConvertToInt()) {
            Integer valid = displayValue(value.intValue());
            if (valid != null) return valid;
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                field + " must be a whole number between " + min + " and " + max.getAsInt() + ", or null.");
    }

    // An impossible value saved by an older version represents an unknown detail.
    public Integer displayValue(Integer value) {
        return value != null && value >= min && value <= max.getAsInt() ? value : null;
    }
}
