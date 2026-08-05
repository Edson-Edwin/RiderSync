import pytest
from app.core.config import Settings


def test_production_weak_secret_key_rejection():
    with pytest.raises(ValueError, match="FATAL SECURITY VIOLATION: Insecure or default SECRET_KEY"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            SECRET_KEY="change-this-super-secret-key-in-production-12345",
            POSTGRES_PASSWORD="strong_prod_pass_123456789"
        )


def test_production_default_postgres_password_rejection():
    with pytest.raises(ValueError, match="FATAL SECURITY VIOLATION: Default or weak POSTGRES_PASSWORD"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            SECRET_KEY="e89f8a847f9b4c6e8d1234567890abcdef12",
            POSTGRES_PASSWORD="roadsync_password"
        )


def test_production_wildcard_cors_rejection():
    with pytest.raises(ValueError, match=r"FATAL SECURITY VIOLATION: Wildcard '\*' CORS origin"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            SECRET_KEY="e89f8a847f9b4c6e8d1234567890abcdef12",
            POSTGRES_PASSWORD="strong_prod_pass_123456789",
            CORS_ORIGINS="*"
        )


def test_production_valid_configuration():
    s = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        SECRET_KEY="e89f8a847f9b4c6e8d1234567890abcdef12",
        POSTGRES_PASSWORD="strong_prod_pass_123456789",
        CORS_ORIGINS="https://app.ridersync.com"
    )
    assert s.ENVIRONMENT == "production"
    assert s.CORS_ORIGINS == ["https://app.ridersync.com"]
