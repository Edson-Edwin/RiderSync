package com.ridersync.rental.dto;

import com.ridersync.rental.domain.PricingUnit;
import java.math.BigDecimal;

public record TripQuote(String currency, PricingUnit pricingUnit, BigDecimal unitPrice, long billableUnits,
                        BigDecimal totalAmount) {}
