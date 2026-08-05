from sqlalchemy.ext.compiler import compiles
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from geoalchemy2 import Geometry
from app.core.config import settings

import geoalchemy2.admin.dialects.sqlite
# No-op overrides for GeoAlchemy2 SQLite DDL listeners so Geometry columns compile inline for SQLite unit testing
geoalchemy2.admin.dialects.sqlite.before_create = lambda table, bind, **kw: None
geoalchemy2.admin.dialects.sqlite.after_create = lambda table, bind, **kw: None
geoalchemy2.admin.dialects.sqlite.before_drop = lambda table, bind, **kw: None
geoalchemy2.admin.dialects.sqlite.after_drop = lambda table, bind, **kw: None

from sqlalchemy import event
from sqlalchemy.engine import Engine

# Cross-database spatial compiler override & SQLite test connection hooks
@compiles(Geometry, 'sqlite')
def compile_geometry_sqlite(type_, compiler, **kw):
    return "GEOMETRY"

@event.listens_for(Engine, "connect")
def register_sqlite_spatial_stubs(dbapi_connection, connection_record):
    """Register dummy stubs for PostGIS/SpatiaLite functions on SQLite test connections."""
    if hasattr(dbapi_connection, "create_function"):
        dbapi_connection.create_function("GeomFromEWKT", 1, lambda val: val)
        dbapi_connection.create_function("ST_GeomFromEWKT", 1, lambda val: val)
        dbapi_connection.create_function("GeomFromText", 1, lambda val: val)
        dbapi_connection.create_function("ST_GeomFromText", 1, lambda val: val)
        dbapi_connection.create_function("AsEWKB", 1, lambda val: val)
        dbapi_connection.create_function("ST_AsEWKB", 1, lambda val: val)
        dbapi_connection.create_function("AsText", 1, lambda val: val)
        dbapi_connection.create_function("ST_AsText", 1, lambda val: val)
        dbapi_connection.create_function("CheckSpatialIndex", 2, lambda a, b: 1)
        dbapi_connection.create_function("CreateSpatialIndex", 2, lambda a, b: 1)
        dbapi_connection.create_function("DisableSpatialIndex", 2, lambda a, b: 1)
        dbapi_connection.create_function("RecoverGeometryColumn", 5, lambda a, b, c, d, e: 1)
        dbapi_connection.create_function("AddGeometryColumn", 6, lambda a, b, c, d, e, f: 1)

engine_kwargs = {
    "echo": False,
    "future": True,
    "pool_recycle": 1800,
    "pool_pre_ping": True,
}
if "sqlite" not in settings.DATABASE_URL:
    engine_kwargs.update({
        "pool_size": 20,
        "max_overflow": 10,
        "pool_timeout": 30,
    })

# FAANG-Grade Async Database Connection Engine with connection pooling & ping verification
engine = create_async_engine(
    settings.DATABASE_URL,
    **engine_kwargs
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False
)

Base = declarative_base()

async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


