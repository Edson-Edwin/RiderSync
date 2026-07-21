import pytest
import asyncio
from fastapi.testclient import TestClient

from app.main import app
from app.core.spatial import haversine_distance_meters, calculate_eta_seconds, interpolate_points

def test_spatial_utilities():
    # San Francisco to San Jose (~65 km)
    dist = haversine_distance_meters(37.7749, -122.4194, 37.3382, -121.8863)
    assert 60000 < dist < 75000

    eta = calculate_eta_seconds(dist, 60.0)
    assert 3000 < eta < 4500

    interp = interpolate_points((37.7749, -122.4194), (37.3382, -121.8863), num_points=5)
    assert len(interp) == 6
    assert interp[0] == [37.7749, -122.4194]

def test_routing_and_geocoding_endpoints():
    client = TestClient(app)

    # 1. Test Geocoding Search
    geo_res = client.get("/api/v1/geocoding/search?q=San+Francisco")
    assert geo_res.status_code == 200, geo_res.text
    geo_data = geo_res.json()
    assert "results" in geo_data
    assert len(geo_data["results"]) > 0
    sf_lat = geo_data["results"][0]["latitude"]
    sf_lon = geo_data["results"][0]["longitude"]

    # 2. Test Reverse Geocoding
    rev_res = client.get(f"/api/v1/geocoding/reverse?lat={sf_lat}&lon={sf_lon}")
    assert rev_res.status_code == 200, rev_res.text
    assert "name" in rev_res.json()

    # 3. Test Routing Engine Calculation
    route_payload = {
        "waypoints": [
            {"latitude": 37.7749, "longitude": -122.4194},
            {"latitude": 37.3382, "longitude": -121.8863}
        ],
        "vehicle_profile": "motorcycle"
    }
    route_res = client.post("/api/v1/routing/calculate-route", json=route_payload)
    assert route_res.status_code == 200, route_res.text
    route_data = route_res.json()
    assert route_data["distance_meters"] > 0
    assert route_data["duration_seconds"] > 0
    assert "geometry" in route_data
    assert route_data["geometry"]["type"] == "LineString"
    assert len(route_data["geometry"]["coordinates"]) > 2
