import pytest
import os

@pytest.fixture(scope="session")
def base_url():
    """Returns the base URL for the API Gateway."""
    return os.getenv("API_GATEWAY_URL", "http://localhost:8080/api")
