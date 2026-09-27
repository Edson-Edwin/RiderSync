import pytest
import os
import psycopg2

@pytest.fixture(scope="session")
def base_url():
    """Returns the base URL for the API Gateway."""
    return os.getenv("API_GATEWAY_URL", "http://localhost:8001/api/v1")

@pytest.fixture(scope="session")
def db_connection():
    """Returns a connection to the auth database to fetch OTPs during tests."""
    conn = psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        dbname=os.getenv("DB_NAME", "auth_db"),
        user=os.getenv("DB_USER", "roadsync"),
        password=os.getenv("DB_PASSWORD", "roadsync_password")
    )
    yield conn
    conn.close()
