package com.ridersync.rides.service;

public class RideFieldException extends IllegalArgumentException {
    private final String field;

    public RideFieldException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String getField() {
        return field;
    }
}
