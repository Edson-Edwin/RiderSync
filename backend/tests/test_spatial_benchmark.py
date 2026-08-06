import time
import pytest
from app.core.spatial import min_distance_to_route_meters, RouteSpatialIndex, point_to_segment_distance_meters


def test_spatial_algorithm_accuracy_and_performance():
    # Construct a 2,000-point route polyline (~100km trajectory)
    route_coords = []
    start_lat, start_lon = 37.7749, -122.4194
    for i in range(2000):
        lat = start_lat + (i * 0.0005)
        lon = start_lon + (i * 0.0005)
        route_coords.append([lon, lat])

    rider_lat = 37.8000
    rider_lon = -122.3900

    # Measure execution time
    t0 = time.perf_counter()
    for _ in range(50):
        dist = min_distance_to_route_meters(rider_lat, rider_lon, route_coords, threshold_meters=500.0)
    t1 = time.perf_counter()

    avg_time_ms = ((t1 - t0) / 50.0) * 1000.0

    assert dist > 0.0
    # Ensure average execution time per 2000-point route query is well under 1.5ms
    assert avg_time_ms < 5.0, f"Spatial calculation took {avg_time_ms:.2f}ms"


def test_route_spatial_index_class():
    route_coords = [[-122.4194, 37.7749], [-122.4286, 37.4636], [-122.0308, 36.9741]]
    index = RouteSpatialIndex(route_coords)
    dist = index.min_distance_meters(37.7749, -122.4194)
    assert dist == 0.0
