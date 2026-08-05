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


def test_auth_and_user_lifecycle():
    client = TestClient(app)

    # 1. Register User
    reg_payload = {
        "email": "rider@example.com",
        "password": "securepassword123",
        "full_name": "Test Rider",
        "phone_number": "+15550001111"
    }
    response = client.post("/api/v1/auth/register", json=reg_payload)
    assert response.status_code == 201, response.text
    data = response.json()
    assert "access_token" in data
    assert data["user"]["email"] == "rider@example.com"
    token = data["access_token"]

    headers = {"Authorization": f"Bearer {token}"}

    # 2. Login User
    login_payload = {
        "email": "rider@example.com",
        "password": "securepassword123"
    }
    response = client.post("/api/v1/auth/login", json=login_payload)
    assert response.status_code == 200, response.text
    assert "access_token" in response.json()

    # 3. Get User Profile (/users/me)
    response = client.get("/api/v1/users/me", headers=headers)
    assert response.status_code == 200
    assert response.json()["full_name"] == "Test Rider"

    # 4. Update Profile (/users/me)
    response = client.patch("/api/v1/users/me", headers=headers, json={"full_name": "Updated Rider Name"})
    assert response.status_code == 200
    assert response.json()["full_name"] == "Updated Rider Name"

    # 5. Add Motorcycle
    moto_payload = {
        "make": "Ducati",
        "model": "Panigale V4",
        "year": 2024,
        "license_plate": "RIDER-1",
        "color": "Red",
        "engine_cc": 1103,
        "is_primary": True
    }
    response = client.post("/api/v1/users/me/motorcycles", headers=headers, json=moto_payload)
    assert response.status_code == 201, response.text
    moto_data = response.json()
    moto_id = moto_data["id"]
    assert moto_data["make"] == "Ducati"

    # 6. List Motorcycles
    response = client.get("/api/v1/users/me/motorcycles", headers=headers)
    assert response.status_code == 200
    assert len(response.json()) == 1

    # 7. Add Emergency Contact
    contact_payload = {
        "name": "Jane Doe",
        "relationship": "Spouse",
        "phone_number": "+15559998888"
    }
    response = client.post("/api/v1/users/me/emergency-contacts", headers=headers, json=contact_payload)
    assert response.status_code == 201, response.text
    contact_data = response.json()
    contact_id = contact_data["id"]
    assert contact_data["name"] == "Jane Doe"

    # 8. Password Reset Request & Confirm
    reset_req = client.post("/api/v1/auth/password-reset-request", json={"email": "rider@example.com"})
    assert reset_req.status_code == 200
    reset_token = reset_req.json().get("reset_token")
    assert reset_token is not None

    reset_confirm = client.post("/api/v1/auth/password-reset-confirm", json={"token": reset_token, "new_password": "newpassword123"})
    assert reset_confirm.status_code == 200

    # Test login with new password
    login_new = client.post("/api/v1/auth/login", json={"email": "rider@example.com", "password": "newpassword123"})
    assert login_new.status_code == 200
