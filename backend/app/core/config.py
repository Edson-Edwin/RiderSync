from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    APP_NAME: str = "RiderSync API"
    ENVIRONMENT: str = "development"
    SECRET_KEY: str = "change-this-super-secret-key-in-production-12345"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440

    POSTGRES_USER: str = "roadsync"
    POSTGRES_PASSWORD: str = "roadsync_password"
    POSTGRES_SERVER: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "roadsync_db"
    DATABASE_URL: str = "postgresql+asyncpg://roadsync:roadsync_password@localhost:5432/roadsync_db"

    REDIS_URL: str = "redis://localhost:6379/0"
    KAFKA_BOOTSTRAP_SERVERS: str = "localhost:9092"
    GRAPHHOPPER_URL: str = "http://localhost:8989"
    PHOTON_URL: str = "http://localhost:2322"

    model_config = SettingsConfigDict(env_file=".env", extra="allow")

settings = Settings()
