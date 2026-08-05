import pytest
import asyncio
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.websockets import WebSocketDisconnect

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


def test_websocket_handshake_auth():
    client = TestClient(app)

    # 1. Register User
    reg_res = client.post("/api/v1/auth/register", json={
        "email": "ws_user@ridersync.app",
        "password": "WSUserPassword123!",
        "full_name": "WS User",
        "phone_number": "+15557778888"
    })
    assert reg_res.status_code == 201
    token = reg_res.json()["access_token"]
    user_id = reg_res.json()["user"]["id"]

    # 2. Connection without token -> Expect WebSocketDisconnect (1008)
    unauth_client = TestClient(app)
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with unauth_client.websocket_connect("/api/v1/tracking/ws/test-ride-123") as ws:
            pass
    assert exc_info.value.code == 1008

    # 3. Connection with valid token in query param -> Expect success
    with client.websocket_connect(f"/api/v1/tracking/ws/test-ride-123?token={token}") as ws:
        ws.send_json({"latitude": 37.7749, "longitude": -122.4194})

    # 4. Connection with valid token in HttpOnly cookie -> Expect success
    with client.websocket_connect(f"/api/v1/tracking/ws/test-ride-123", cookies={"ridersync_token": token}) as ws:
        ws.send_json({"latitude": 37.7749, "longitude": -122.4194})
