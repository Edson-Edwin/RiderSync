package com.ridersync.rental.controller;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.HashMap;
import java.util.Map;

@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(org.springframework.dao.DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, String>> handleDatabaseConflict(org.springframework.dao.DataIntegrityViolationException ex) {
        String state = "";
        for (Throwable cause = ex; cause != null; cause = cause.getCause()) {
            if (cause instanceof java.sql.SQLException sql) { state = sql.getSQLState(); break; }
        }
        if ("23P01".equals(state)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("message", "This bike is unavailable during the selected interval"));
        }
        if ("23505".equals(state)) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("message", "Resource already exists"));
        }
        return ResponseEntity.badRequest().body(Map.of("message", "Invalid resource data"));
    }

    @ExceptionHandler(SecurityException.class)
    public ResponseEntity<Map<String, String>> handleForbidden(SecurityException ex) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("message", "You do not have permission to modify this resource"));
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> unreadableInput(org.springframework.http.converter.HttpMessageNotReadableException ex) {
        if (ex.getCause() instanceof com.fasterxml.jackson.databind.JsonMappingException mapping && !mapping.getPath().isEmpty()) {
            String field = mapping.getPath().get(0).getFieldName();
            if (field != null) return ResponseEntity.badRequest().body(Map.of("field", field, "message", "Enter a valid value for " + field + "."));
        }
        return ResponseEntity.badRequest().body(Map.of("message", "Supply a valid JSON request."));
    }

    @ExceptionHandler(com.ridersync.rental.service.ListingFieldException.class)
    public ResponseEntity<Map<String, String>> handleListingField(com.ridersync.rental.service.ListingFieldException ex) {
        return ResponseEntity.badRequest().body(Map.of("field", ex.getField(), "message", ex.getMessage()));
    }

    @ExceptionHandler(com.ridersync.rental.service.BookingQuoteChangedException.class)
    public ResponseEntity<Map<String,Object>> handleChangedQuote(com.ridersync.rental.service.BookingQuoteChangedException ex) {
        Map<String,Object> response = new HashMap<>();
        response.put("field",ex.getField());
        response.put("message",ex.getMessage());
        response.put("currentQuote",ex.getCurrentQuote());
        return ResponseEntity.status(ex.getStatus()).body(response);
    }

    @ExceptionHandler(com.ridersync.rental.service.BookingFieldException.class)
    public ResponseEntity<Map<String, String>> handleBookingField(com.ridersync.rental.service.BookingFieldException ex) {
        return ResponseEntity.status(ex.getStatus()).body(Map.of("field", ex.getField(), "message", ex.getMessage()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> handleIllegalArgumentException(IllegalArgumentException ex) {
        Map<String, String> response = new HashMap<>();
        response.put("message", ex.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(response);
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, String>> handleIllegalStateException(IllegalStateException ex) {
        Map<String, String> response = new HashMap<>();
        response.put("message", ex.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(response);
    }
}
