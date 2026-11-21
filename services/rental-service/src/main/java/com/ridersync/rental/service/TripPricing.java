package com.ridersync.rental.service;

import com.ridersync.rental.domain.PricingUnit;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.dto.TripQuote;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;

final class TripPricing {
    private TripPricing() {}

    // Discovery binds these exact unit counts into the search query; checkout uses them again under the listing lock.
    static long billableUnits(Instant pickup, Instant dropoff, PricingUnit unit) {
        Duration duration = Duration.between(pickup,dropoff);
        long secondsPerUnit = switch (unit) {
            case HOURLY -> 3600;
            case DAILY -> 86_400;
            case MONTHLY -> 30 * 86_400;
        };
        long whole = duration.getSeconds() / secondsPerUnit;
        boolean hasRemainder = duration.getSeconds() % secondsPerUnit != 0 || duration.getNano() != 0;
        return whole + (hasRemainder ? 1 : 0);
    }

    static BigDecimal rate(RentalListing listing, PricingUnit unit) {
        return switch (unit) {
            case HOURLY -> listing.getHourlyPrice();
            case DAILY -> listing.getDailyPrice();
            case MONTHLY -> listing.getMonthlyPrice();
        };
    }

    static TripQuote best(RentalListing listing, String selection, Instant pickup, Instant dropoff) {
        TripQuote best = null;
        for (PricingUnit unit : PricingUnit.values()) {
            if (!"ALL".equals(selection) && !unit.name().equals(selection)) continue;
            BigDecimal rate = rate(listing,unit);
            if (!ListingPublication.fitsRupeeAmount(rate)) continue;
            long units = billableUnits(pickup,dropoff,unit);
            BigDecimal total = rate.multiply(BigDecimal.valueOf(units));
            if (ListingPublication.fitsRupeeAmount(total) && (best==null || total.compareTo(best.totalAmount())<0))
                best = new TripQuote("INR",unit,rate,units,total);
        }
        return best;
    }
}
