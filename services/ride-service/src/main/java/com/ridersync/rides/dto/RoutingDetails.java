package com.ridersync.rides.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record RoutingDetails(@JsonProperty("requested_profile") String requestedProfile, String provider,
        @JsonProperty("effective_profile") String effectiveProfile, @JsonProperty("route_kind") String routeKind,
        @JsonProperty("motorcycle_access_verified") boolean motorcycleAccessVerified) {

    public static RoutingDetails saved(String requested, String source) {
        String vehicle=requested==null ? "motorcycle" : requested;
        if ("openrouteservice".equals(source)) return new RoutingDetails(vehicle,source,"driving-car","road",false);
        if ("graphhopper".equals(source)) return new RoutingDetails(vehicle,source,"car","road",false);
        if ("unavailable".equals(source)) return new RoutingDetails(vehicle,"none","","unavailable",false);
        return new RoutingDetails(vehicle,"unknown","","unknown",false);
    }
}
