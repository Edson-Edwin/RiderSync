package com.ridersync.rental.service;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.RentalListing;
import java.math.BigDecimal;
import java.time.Year;
import java.time.ZoneOffset;
import java.util.regex.Pattern;

final class ListingPublication {
    private static final BigDecimal MAX_PRICE = new BigDecimal("99999999.99");
    private static final Pattern EDGE_SPACE = Pattern.compile("(?U)^\\s+|\\s+$");

    private ListingPublication() {}

    static void validate(RentalListing bike) {
        boolean publish = bike.getStatus() == ListingStatus.ACTIVE;
        bike.setMake(identity("make", bike.getMake(), publish));
        bike.setModel(identity("model", bike.getModel(), publish));
        int lastYear = Year.now(ZoneOffset.UTC).getValue() + 1;
        Integer year = bike.getYear();
        if ((publish && year == null) || (year != null && (year < 1885 || year > lastYear))) {
            throw new ListingFieldException("year", "Enter a model year between 1885 and " + lastYear + ".");
        }
        Integer cc = bike.getDisplacementCc();
        if (cc != null && (cc < 1 || cc > 10000)) {
            throw new ListingFieldException("displacementCc", "Enter an engine size between 1 and 10,000 cc.");
        }
        if (publish && bike.getLocation() == null) {
            throw new ListingFieldException("latitude", "Choose the bike's pickup location before publishing.");
        }
        if (bike.getLocation() != null) {
            var point = bike.getLocation();
            if (point.isEmpty() || !Double.isFinite(point.getY()) || Math.abs(point.getY()) > 90) {
                throw new ListingFieldException("latitude", "Choose a pickup latitude between −90 and 90.");
            }
            if (!Double.isFinite(point.getX()) || Math.abs(point.getX()) > 180) {
                throw new ListingFieldException("longitude", "Choose a pickup longitude between −180 and 180.");
            }
        }
        String title = bike.getBikeTitle();
        if (title != null && title.codePointCount(0, title.length()) > 255) {
            throw new ListingFieldException("bikeTitle", "Enter a listing title of up to 255 characters.");
        }
        rate("hourlyPrice", bike.getHourlyPrice());
        rate("dailyPrice", bike.getDailyPrice());
        rate("monthlyPrice", bike.getMonthlyPrice());
        if (publish && bike.getHourlyPrice() == null && bike.getDailyPrice() == null && bike.getMonthlyPrice() == null) {
            throw new ListingFieldException("dailyPrice", "Set at least one hourly, daily, or monthly rate before publishing.");
        }
        if (publish && !bike.isHasRentalPermission()) {
            throw new ListingFieldException("hasRentalPermission", "Confirm that this motorcycle has rental permission before publishing.");
        }
    }

    private static String identity(String field, String raw, boolean required) {
        String value = raw == null ? "" : EDGE_SPACE.matcher(raw).replaceAll("");
        if ((required && value.isEmpty()) || value.codePointCount(0, value.length()) > 100) {
            throw new ListingFieldException(field, "Enter a " + field + " between 1 and 100 characters.");
        }
        return value.isEmpty() ? null : value;
    }

    static boolean fitsRupeeAmount(BigDecimal value) {
        return value != null && value.signum() > 0 && value.compareTo(MAX_PRICE) <= 0 && value.stripTrailingZeros().scale() <= 2;
    }

    private static void rate(String field, BigDecimal value) {
        if (value != null && !fitsRupeeAmount(value)) {
            throw new ListingFieldException(field, "Enter a rate from ₹0.01 to ₹99,999,999.99 with at most two decimal places.");
        }
    }
}
