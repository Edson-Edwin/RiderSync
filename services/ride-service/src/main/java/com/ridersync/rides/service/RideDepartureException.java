package com.ridersync.rides.service;

public class RideDepartureException extends IllegalArgumentException {
    private final String field;

    public RideDepartureException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String getField() {
        return field;
    }
}
