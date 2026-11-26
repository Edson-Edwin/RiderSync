import pytest
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "UP"
    assert data["service"] == "ai-service"

def test_route_optimization_valid():
    payload = {
        "waypoints": [
            {"latitude": 13.3702, "longitude": 77.6835, "location_name": "Nandi Hills"},
            {"latitude": 12.9716, "longitude": 77.5946, "location_name": "Bengaluru Central"}
        ],
        "prefer_scenic": True,
        "avoid_highways": False,
        "region": "IN"
    }
    response = client.post("/api/v1/ai/optimize-route", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "success"
    assert len(data["optimized_waypoints"]) == 2
    assert data["optimized_waypoints"] == payload["waypoints"]
    assert data["unapplied_preferences"] == ["prefer_scenic"]

def test_route_optimization_insufficient_waypoints():
    payload = {
        "waypoints": [
            {"latitude": 13.3702, "longitude": 77.6835}
        ]
    }
    response = client.post("/api/v1/ai/optimize-route", json=payload)
    assert response.status_code == 400

def test_safety_score_low_risk():
    payload = {
        "average_speed_kmh": 65.0,
        "max_speed_kmh": 85.0,
        "hard_braking_count": 0,
        "rapid_acceleration_count": 1,
        "night_riding": False,
        "region": "IN"
    }
    response = client.post("/api/v1/ai/safety-score", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["safety_score"] > 80.0
    assert data["risk_level"] == "LOW"
    assert data["region"] == "IN"

def test_safety_score_high_risk_speeding():
    payload = {
        "average_speed_kmh": 110.0,
        "max_speed_kmh": 140.0,
        "hard_braking_count": 4,
        "rapid_acceleration_count": 3,
        "night_riding": True,
        "region": "IN"
    }
    response = client.post("/api/v1/ai/safety-score", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert data["safety_score"] < 70.0
    assert "Speed exceeded the scoring threshold" in data["feedback"][0]

def test_route_preserves_endpoints_and_reports_unavailable_preferences():
    points = [dict(latitude=0, longitude=lng, location_name=str(i))
              for i, lng in enumerate((179, 0, -179, -40))]
    result = client.post("/api/v1/ai/optimize-route", json={
        "waypoints": points, "prefer_scenic": False, "avoid_highways": True,
    })
    assert result.status_code == 200
    assert result.json()["optimized_waypoints"] == [points[i] for i in (0, 2, 1, 3)]
    assert result.json()["unapplied_preferences"] == ["avoid_highways"]


@pytest.mark.parametrize("field,value", [
    ("average_speed_kmh", -1), ("max_speed_kmh", -1), ("average_speed_kmh", 81),
    ("hard_braking_count", -2), ("rapid_acceleration_count", -1),
])
def test_score_rejects_incoherent_inputs(field, value):
    payload = dict(average_speed_kmh=60, max_speed_kmh=80, hard_braking_count=0, rapid_acceleration_count=0)
    payload[field] = value
    assert client.post("/api/v1/ai/safety-score", json=payload).status_code == 422
