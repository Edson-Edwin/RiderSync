import time
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.core.database import engine, Base

logger = logging.getLogger("ridersync.api")

# Import all models to ensure they are registered with SQLAlchemy Base metadata
import app.modules.users.models  # noqa
import app.modules.auth.models   # noqa
import app.modules.rides.models  # noqa
import app.modules.tracking.models  # noqa

from app.modules.auth.router import router as auth_router
from app.modules.users.router import router as users_router
from app.modules.rides.router import router as rides_router
from app.modules.routing.router import router as routing_router
from app.modules.geocoding.router import router as geocoding_router
from app.modules.communication.router import router as communication_router
from app.modules.media.router import router as media_router
from app.modules.tracking.router import router as tracking_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Perform database connection readiness check (Alembic handles migrations out-of-band)
    try:
        async with engine.connect() as conn:
            await conn.execute(select(1))
        logger.info("Database connection verified successfully.")
    except Exception as e:
        logger.warning(f"Database connection check warning: {e}")
    yield
    # Graceful shutdown cleanup
    await engine.dispose()
    logger.info("Database engine resources disposed cleanly.")


app = FastAPI(
    title=settings.APP_NAME,
    description="RiderSync FAANG-Grade Intelligent Motorcycle Group Riding Platform API",
    version="1.0.0",
    lifespan=lifespan
)

# Global Security & Latency Headers Middleware
@app.middleware("http")
async def add_security_and_timing_headers(request: Request, call_next):
    start_time = time.perf_counter()
    response = await call_next(request)
    process_time_ms = (time.perf_counter() - start_time) * 1000.0

    response.headers["X-Response-Time-Ms"] = f"{process_time_ms:.2f}"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    return response


# Global Exception Handlers for Production Hardening
@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError):
    logger.error(f"Database error during request {request.url}: {exc}")
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "A database error occurred. Please try again later.", "code": "DATABASE_ERROR"}
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled server exception on {request.url}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal server error occurred.", "code": "INTERNAL_SERVER_ERROR"}
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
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
app.include_router(tracking_router, prefix=api_v1_prefix)
app.include_router(communication_router, prefix=api_v1_prefix)
app.include_router(media_router, prefix=api_v1_prefix)


@app.get("/health", tags=["Health"])
async def health_check():
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "env": settings.ENVIRONMENT,
        "timestamp": time.time()
    }

