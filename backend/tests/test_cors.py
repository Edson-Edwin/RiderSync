import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.core.config import Settings

def test_cors_preflight_allowed_origin():
    client = TestClient(app)
    headers = {
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization, Content-Type",
    }
    response = client.options("/api/v1/auth/login", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert response.headers.get("access-control-allow-credentials") == "true"
    assert response.headers.get("access-control-allow-origin") != "*"


def test_cors_preflight_disallowed_origin():
    client = TestClient(app)
    headers = {
        "Origin": "http://unauthorized-malicious-domain.com",
        "Access-Control-Request-Method": "GET",
    }
    response = client.options("/health", headers=headers)
    assert response.headers.get("access-control-allow-origin") != "http://unauthorized-malicious-domain.com"
    assert response.headers.get("access-control-allow-origin") != "*"


def test_cors_origins_settings_parsing():
    # Test comma-separated string parsing
    s1 = Settings(CORS_ORIGINS="http://app.com, http://admin.com")
    assert s1.CORS_ORIGINS == ["http://app.com", "http://admin.com"]

    # Test JSON array string parsing
    s2 = Settings(CORS_ORIGINS='["http://app.com", "http://admin.com"]')
    assert s2.CORS_ORIGINS == ["http://app.com", "http://admin.com"]

    # Test list input
    s3 = Settings(CORS_ORIGINS=["http://app.com"])
    assert s3.CORS_ORIGINS == ["http://app.com"]
