import pytest
from app.modules.rides.models import Ride, RideWaypoint
from app.modules.tracking.models import RiderTelemetryHistory


def test_spatial_gist_indexes_defined():
    """Verify PostGIS GiST spatial indexes are explicitly declared on geometry columns."""
    
    # Check Ride model route_line GiST index
    ride_indexes = {idx.name: idx for idx in Ride.__table__.indexes}
    assert "idx_rides_route_line_gist" in ride_indexes
    route_line_idx = ride_indexes["idx_rides_route_line_gist"]
    assert route_line_idx.dialect_options["postgresql"]["using"] == "gist"
    assert "route_line" in [c.name for c in route_line_idx.columns]

    # Check RideWaypoint model location GiST index
    wp_indexes = {idx.name: idx for idx in RideWaypoint.__table__.indexes}
    assert "idx_ride_waypoints_location_gist" in wp_indexes
    wp_location_idx = wp_indexes["idx_ride_waypoints_location_gist"]
    assert wp_location_idx.dialect_options["postgresql"]["using"] == "gist"
    assert "location" in [c.name for c in wp_location_idx.columns]

    # Check RiderTelemetryHistory model location GiST index
    telemetry_indexes = {idx.name: idx for idx in RiderTelemetryHistory.__table__.indexes}
    assert "idx_rider_telemetry_location_gist" in telemetry_indexes
    telemetry_location_idx = telemetry_indexes["idx_rider_telemetry_location_gist"]
    assert telemetry_location_idx.dialect_options["postgresql"]["using"] == "gist"
    assert "location" in [c.name for c in telemetry_location_idx.columns]
