package com.ridersync.rental.service;

import org.springframework.http.HttpStatus;

public class BookingTimeException extends IllegalArgumentException {
    private final HttpStatus status;
    private final String field;

    public BookingTimeException(HttpStatus status, String field, String message) {
        super(message);
        this.status = status;
        this.field = field;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getField() {
        return field;
    }
}
