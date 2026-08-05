import pytest
import asyncio
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.core.database import Base
from app.core.dependencies import get_db

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

engine_test = create_async_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = async_sessionmaker(bind=engine_test, class_=AsyncSession, expire_on_commit=False)

async def override_get_db():
    async with TestingSessionLocal() as session:
        yield session

async def init_db():
    async with engine_test.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

async def drop_db():
    async with engine_test.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)

@pytest.fixture(scope="module", autouse=True)
def setup_database():
    app.dependency_overrides[get_db] = override_get_db
    asyncio.run(init_db())
    yield
    asyncio.run(drop_db())
    app.dependency_overrides.clear()


def test_live_tracking_full_lifecycle():
    client = TestClient(app)

    # 1. Register User (Leader)
    leader_reg = client.post("/api/v1/auth/register", json={
        "email": "tracker_leader@ridersync.app",
        "password": "LeaderPassword123!",
        "full_name": "Tracking Leader",
        "phone_number": "+15559990000"
    })
    assert leader_reg.status_code == 201
    leader_token = leader_reg.json()["access_token"]
    leader_id = leader_reg.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {leader_token}"}

    # 2. Create Ride with Polyline Waypoints
    ride_payload = {
        "title": "Skyline Boulevard Cruise",
        "vehicle_profile": "motorcycle",
        "waypoints": [
            {"order": 0, "name": "Start", "latitude": 37.7749, "longitude": -122.4194},
            {"order": 1, "name": "Finish", "latitude": 37.3382, "longitude": -121.8863}
        ]
    }
    create_res = client.post("/api/v1/rides/", headers=headers, json=ride_payload)
    assert create_res.status_code == 201
    ride_data = create_res.json()
    ride_id = ride_data["id"]

    # 3. Post Telemetry Location Update (On route start: 37.7749, -122.4194)
    loc_payload = {
        "latitude": 37.7749,
        "longitude": -122.4194,
        "speed": 65.0,
        "heading": 180.0,
        "battery_level": 92.0
    }
    loc_res = client.post(f"/api/v1/tracking/rides/{ride_id}/location", headers=headers, json=loc_payload)
    assert loc_res.status_code == 200, loc_res.text
    saved_loc = loc_res.json()
    assert saved_loc["latitude"] == 37.7749
    assert saved_loc["speed"] == 65.0

    # 4. Retrieve Live Ride Locations from Redis Tracking Cache
    cache_res = client.get(f"/api/v1/tracking/rides/{ride_id}/locations", headers=headers)
    assert cache_res.status_code == 200
    locations = cache_res.json()
    assert len(locations) >= 1
    assert locations[0]["user_id"] == leader_id

    # 5. Search Nearby Active Riders
    nearby_res = client.get("/api/v1/tracking/nearby-riders?lat=37.7750&lon=-122.4190&radius_meters=2000", headers=headers)
    assert nearby_res.status_code == 200
    nearby_data = nearby_res.json()
    assert len(nearby_data) >= 1
    assert nearby_data[0]["user_id"] == leader_id

    # 6. Perform Spatial Off-Route Detection (On Route -> Expect is_off_route: False)
    on_route_check = client.post("/api/v1/tracking/check-off-route", headers=headers, json={
        "ride_id": ride_id,
        "latitude": 37.7749,
        "longitude": -122.4194,
        "threshold_meters": 100.0
    })
    assert on_route_check.status_code == 200
    on_route_data = on_route_check.json()
    assert on_route_data["is_off_route"] is False
    assert on_route_data["distance_off_route_meters"] <= 10.0

    # 7. Perform Spatial Off-Route Detection (Far Off Route -> Expect is_off_route: True)
    off_route_check = client.post("/api/v1/tracking/check-off-route", headers=headers, json={
        "ride_id": ride_id,
        "latitude": 38.0000,  # ~25 km north of SF route
        "longitude": -122.0000,
        "threshold_meters": 100.0
    })
    assert off_route_check.status_code == 200
    off_route_data = off_route_check.json()
    assert off_route_data["is_off_route"] is True
    assert off_route_data["distance_off_route_meters"] > 100.0

    # 8. Test Real-time WebSocket Broadcast Connection
    with client.websocket_connect(f"/api/v1/tracking/ws/{ride_id}?user_id={leader_id}&token={leader_token}") as ws:
        # Send location payload over WebSocket
        ws.send_json({
            "latitude": 37.5000,
            "longitude": -122.2000,
            "speed": 72.5,
            "heading": 135.0,
            "battery_level": 88.0
        })
