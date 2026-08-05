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


def test_ride_management_full_lifecycle():
    client = TestClient(app)

    # 1. Register User 1 (Leader)
    leader_reg = client.post("/api/v1/auth/register", json={
        "email": "leader@ridersync.app",
        "password": "LeaderPassword123!",
        "full_name": "Ride Leader",
        "phone_number": "+15551112222"
    })
    assert leader_reg.status_code == 201
    leader_token = leader_reg.json()["access_token"]
    leader_id = leader_reg.json()["user"]["id"]
    leader_headers = {"Authorization": f"Bearer {leader_token}"}

    # 2. Register User 2 (Rider)
    rider_reg = client.post("/api/v1/auth/register", json={
        "email": "rider2@ridersync.app",
        "password": "RiderPassword123!",
        "full_name": "Rider Two",
        "phone_number": "+15553334444"
    })
    assert rider_reg.status_code == 201
    rider_token = rider_reg.json()["access_token"]
    rider_id = rider_reg.json()["user"]["id"]
    rider_headers = {"Authorization": f"Bearer {rider_token}"}

    # 3. Create Multi-Stop Ride (Origin -> Stop -> Destination)
    ride_payload = {
        "title": "Pacific Coast Highway Weekend Ride",
        "description": "Scenic highway cruise with coffee stop",
        "vehicle_profile": "motorcycle",
        "waypoints": [
            {"order": 0, "name": "San Francisco Start", "latitude": 37.7749, "longitude": -122.4194},
            {"order": 1, "name": "Half Moon Bay Coffee", "latitude": 37.4636, "longitude": -122.4286},
            {"order": 2, "name": "Santa Cruz Finish", "latitude": 36.9741, "longitude": -122.0308}
        ]
    }
    create_res = client.post("/api/v1/rides/", headers=leader_headers, json=ride_payload)
    assert create_res.status_code == 201, create_res.text
    ride_data = create_res.json()
    ride_id = ride_data["id"]

    assert ride_data["title"] == "Pacific Coast Highway Weekend Ride"
    assert ride_data["status"] == "scheduled"
    assert ride_data["total_distance_meters"] > 0
    assert ride_data["total_duration_seconds"] > 0
    assert len(ride_data["waypoints"]) == 3
    assert len(ride_data["participants"]) == 1
    assert ride_data["participants"][0]["user_id"] == leader_id
    assert ride_data["participants"][0]["role"] == "leader"

    # 4. Get Ride Details
    get_res = client.get(f"/api/v1/rides/{ride_id}")
    assert get_res.status_code == 200
    assert get_res.json()["id"] == ride_id

    # 5. List All Rides
    list_res = client.get("/api/v1/rides/", headers=leader_headers)
    assert list_res.status_code == 200
    assert len(list_res.json()) >= 1

    # 6. Update Ride (Add a 4th waypoint & change title)
    update_payload = {
        "title": "PCH & Big Sur Grand Tour",
        "waypoints": [
            {"order": 0, "name": "San Francisco Start", "latitude": 37.7749, "longitude": -122.4194},
            {"order": 1, "name": "Half Moon Bay Coffee", "latitude": 37.4636, "longitude": -122.4286},
            {"order": 2, "name": "Santa Cruz", "latitude": 36.9741, "longitude": -122.0308},
            {"order": 3, "name": "Monterey Bay", "latitude": 36.6002, "longitude": -121.8947}
        ]
    }
    update_res = client.put(f"/api/v1/rides/{ride_id}", headers=leader_headers, json=update_payload)
    assert update_res.status_code == 200, update_res.text
    updated_ride = update_res.json()
    assert updated_ride["title"] == "PCH & Big Sur Grand Tour"
    assert len(updated_ride["waypoints"]) == 4

    # 7. Update Ride Status to Active
    status_res = client.patch(f"/api/v1/rides/{ride_id}/status", headers=leader_headers, json={"status": "active"})
    assert status_res.status_code == 200
    assert status_res.json()["status"] == "active"

    # 8. Invite Rider 2 by email
    invite_res = client.post(f"/api/v1/rides/{ride_id}/invitations", headers=leader_headers, json={"invitee_email": "rider2@ridersync.app"})
    assert invite_res.status_code == 201, invite_res.text
    invitation_data = invite_res.json()
    invitation_id = invitation_data["id"]
    assert invitation_data["status"] == "pending"

    # 9. Rider 2 checks my invitations
    my_inv_res = client.get("/api/v1/rides/invitations/me", headers=rider_headers)
    assert my_inv_res.status_code == 200
    assert len(my_inv_res.json()) == 1
    assert my_inv_res.json()[0]["id"] == invitation_id

    # 10. Rider 2 accepts invitation
    accept_res = client.patch(f"/api/v1/rides/invitations/{invitation_id}", headers=rider_headers, json={"status": "accepted"})
    assert accept_res.status_code == 200
    assert accept_res.json()["status"] == "accepted"

    # 11. Check participants list (should now contain Leader and Rider 2)
    parts_res = client.get(f"/api/v1/rides/{ride_id}/participants")
    assert parts_res.status_code == 200
    parts_data = parts_res.json()
    assert len(parts_data) == 2

    # 12. Leader updates Rider 2 role to "sweeper"
    role_res = client.patch(f"/api/v1/rides/{ride_id}/participants/{rider_id}/role", headers=leader_headers, json={"role": "sweeper"})
    assert role_res.status_code == 200
    assert role_res.json()["role"] == "sweeper"

    # 13. Rider 2 leaves the ride
    leave_res = client.post(f"/api/v1/rides/{ride_id}/leave", headers=rider_headers)
    assert leave_res.status_code == 200

    # 14. Leader deletes the ride
    del_res = client.delete(f"/api/v1/rides/{ride_id}", headers=leader_headers)
    assert del_res.status_code == 200
