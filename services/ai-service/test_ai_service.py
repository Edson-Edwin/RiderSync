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
    assert "sorted by coordinates" in data["recommendation"]
    assert data["optimized_waypoints"][0]["location_name"] == "Bengaluru Central"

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


def test_route_limits():
    point = {"latitude": 10, "longitude": 20}
    for points in [[point, dict(point, latitude=91)], [point] * 257]:
        assert client.post("/api/v1/ai/optimize-route", json={"waypoints": points}).status_code == 422


@pytest.mark.parametrize("brakes,score,risk", [(0, 100, "LOW"), (5, 80, "LOW"),
                                               (10, 60, "MEDIUM"), (30, 0, "HIGH")])
def test_score_boundaries(brakes, score, risk):
    payload = dict(average_speed_kmh=20, max_speed_kmh=30, hard_braking_count=brakes,
                   rapid_acceleration_count=0)
    result = client.post("/api/v1/ai/safety-score", json=payload).json()
    assert (result["safety_score"], result["risk_level"], result["method"]) == (score, risk, "heuristic")
    payload["hard_braking_count"] = -1
    assert client.post("/api/v1/ai/safety-score", json=payload).status_code == 422
