package com.ridersync.rental.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import org.springframework.http.HttpStatus;

public final class TripTerms {
    private TripTerms() {}

    /** PostgreSQL text cannot contain NUL, so the separator preserves field boundaries. */
    public static String key(String rentalTerms, String mileage, String fuelPolicy, String pickupHours) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            for (String value : new String[] {rentalTerms, mileage, fuelPolicy, pickupHours}) {
                if (value != null) digest.update(value.getBytes(StandardCharsets.UTF_8));
                digest.update((byte) 0);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    static void verify(String reviewed, String rentalTerms, String mileage, String fuelPolicy, String pickupHours) {
        if (reviewed == null) return; // Older clients did not submit a terms fingerprint.
        if (!reviewed.equals(key(rentalTerms, mileage, fuelPolicy, pickupHours))) {
            throw new BookingFieldException(HttpStatus.CONFLICT, "reviewedTermsKey",
                    "The agency changed the trip terms. Review the current mileage, fuel policy, pickup hours and rental conditions.");
        }
    }
}
