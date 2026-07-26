package com.ridersync.rides.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

/** Optional facilities and time budget for one particular visit on an itinerary. */
@Embeddable
public record StopPlan(
        @Column(name = "stop_kind") String kind,
        @Column(name = "dwell_minutes") Integer dwellMinutes,
        @Column(name = "stop_facilities") String facilities) {}
