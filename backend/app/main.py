from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.database import engine, Base

# Import all models to ensure they are registered with SQLAlchemy Base metadata
import app.modules.users.models  # noqa
import app.modules.auth.models   # noqa

from app.modules.auth.router import router as auth_router
from app.modules.users.router import router as users_router
from app.modules.rides.router import router as rides_router
from app.modules.routing.router import router as routing_router
from app.modules.geocoding.router import router as geocoding_router
from app.modules.tracking.websocket import router as tracking_ws_router
from app.modules.communication.router import router as communication_router
from app.modules.media.router import router as media_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: create tables automatically if DB is reachable
    try:
        conn = await engine.connect()
        async with conn.begin():
            await conn.run_sync(Base.metadata.create_all)
        await conn.close()
    except BaseException as e:
        print(f"[Warning] Database auto-migration skipped: {e}")
    yield


app = FastAPI(
    title=settings.APP_NAME,
    description="RiderSync Intelligent Motorcycle Group Riding Platform API",
    version="1.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API v1 Router inclusion
api_v1_prefix = "/api/v1"
app.include_router(auth_router, prefix=api_v1_prefix)
app.include_router(users_router, prefix=api_v1_prefix)
app.include_router(rides_router, prefix=api_v1_prefix)
app.include_router(routing_router, prefix=api_v1_prefix)
app.include_router(geocoding_router, prefix=api_v1_prefix)
app.include_router(tracking_ws_router, prefix=api_v1_prefix)
app.include_router(communication_router, prefix=api_v1_prefix)
app.include_router(media_router, prefix=api_v1_prefix)

@app.get("/health", tags=["Health"])
async def health_check():
    return {"status": "ok", "app": settings.APP_NAME, "env": settings.ENVIRONMENT}
