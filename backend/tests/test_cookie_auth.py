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


def test_httponly_cookie_auth_flow():
    client = TestClient(app)

    # 1. Register user & verify Set-Cookie header is returned with HttpOnly & SameSite
    reg_res = client.post("/api/v1/auth/register", json={
        "email": "cookie_user@ridersync.app",
        "password": "CookiePassword123!",
        "full_name": "Cookie User",
        "phone_number": "+15550001111"
    })
    assert reg_res.status_code == 201
    assert "ridersync_token" in reg_res.cookies
    assert "ridersync_token" in reg_res.headers.get("set-cookie", "").lower()
    assert "httponly" in reg_res.headers.get("set-cookie", "").lower()
    assert "samesite=lax" in reg_res.headers.get("set-cookie", "").lower()

    # 2. Authenticate /users/me using ONLY the HttpOnly cookie (no Authorization header)
    me_res = client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "cookie_user@ridersync.app"

    # 3. Call POST /auth/logout and verify cookie is cleared
    logout_res = client.post("/api/v1/auth/logout")
    assert logout_res.status_code == 200
    assert logout_res.json()["message"] == "Successfully logged out."

    # 4. Attempt unauthenticated request after logout
    unauth_res = client.get("/api/v1/auth/me")
    assert unauth_res.status_code == 401
