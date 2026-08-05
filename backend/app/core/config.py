import json
from typing import List, Union
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    APP_NAME: str = "RiderSync API"
    ENVIRONMENT: str = "development"
    SECRET_KEY: str = "change-this-super-secret-key-in-production-12345"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440

    CORS_ORIGINS: Union[List[str], str] = [
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
    ]

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str):
            v = v.strip()
            if not v:
                return []
            if v.startswith("[") and v.endswith("]"):
                try:
                    return json.loads(v)
                except Exception:
                    pass
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, list):
            return v
        raise ValueError(f"Invalid CORS_ORIGINS format: {v}")

    POSTGRES_USER: str = "roadsync"
    POSTGRES_PASSWORD: str = "roadsync_password"
    POSTGRES_SERVER: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "roadsync_db"
    DATABASE_URL: str | None = None

    REDIS_URL: str = "redis://localhost:6379/0"
    KAFKA_BOOTSTRAP_SERVERS: str = "localhost:9092"
    GRAPHHOPPER_URL: str = "http://localhost:8989"
    PHOTON_URL: str = "http://localhost:2322"

    model_config = SettingsConfigDict(env_file=".env", extra="allow")

    def model_post_init(self, __context):
        if not self.DATABASE_URL:
            self.DATABASE_URL = f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@{self.POSTGRES_SERVER}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"

        # Production Environment Hardening & Fatal Secret Validation
        if self.ENVIRONMENT.lower() in ("production", "prod"):
            insecure_defaults = {
                "change-this-super-secret-key-in-production-12345",
                "secret",
                "secretkey",
                "password",
                "12345",
                "123456",
                "admin",
            }

            sec_key_lower = self.SECRET_KEY.lower()
            if sec_key_lower in insecure_defaults or "change-this" in sec_key_lower or len(self.SECRET_KEY) < 32:
                raise ValueError(
                    "FATAL SECURITY VIOLATION: Insecure or default SECRET_KEY detected in production! "
                    "A strong random secret key of at least 32 characters must be injected via environment variables."
                )

            pg_pass_lower = self.POSTGRES_PASSWORD.lower()
            if pg_pass_lower in ("roadsync_password", "password", "postgres", "admin", "123456"):
                raise ValueError(
                    "FATAL SECURITY VIOLATION: Default or weak POSTGRES_PASSWORD detected in production! "
                    "A strong database password must be injected via environment variables."
                )

            cors_list = self.CORS_ORIGINS if isinstance(self.CORS_ORIGINS, list) else [self.CORS_ORIGINS]
            if "*" in cors_list:
                raise ValueError(
                    "FATAL SECURITY VIOLATION: Wildcard '*' CORS origin is strictly forbidden in production!"
                )

settings = Settings()

