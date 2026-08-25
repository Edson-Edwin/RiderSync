package com.ridersync.rental.service;

public class ListingFieldException extends IllegalArgumentException {
    private final String field;

    public ListingFieldException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String getField() {
        return field;
    }
}
