import pytest
from pydantic import ValidationError

from app.config import Settings


def test_default_settings_are_valid() -> None:
    settings = Settings(_env_file=None)
    assert settings.APP_NAME == "EVOLV API"
    assert settings.APP_ENV == "development"
    assert settings.DATABASE_URL.startswith("postgresql+psycopg://")
    assert settings.cors_origins_list == ["http://localhost:5173"]


def test_cors_origins_parses_comma_separated_values() -> None:
    settings = Settings(
        _env_file=None,
        CORS_ORIGINS="http://localhost:5173, http://127.0.0.1:5173 ",
    )
    assert settings.cors_origins_list == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


def test_invalid_database_url_raises_validation_error() -> None:
    with pytest.raises(ValidationError, match="PostgreSQL connection URL"):
        Settings(_env_file=None, DATABASE_URL="sqlite:///./local.db")


def test_invalid_app_env_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, APP_ENV="staging")  # type: ignore[arg-type]


def test_production_requires_strong_jwt_secret_and_secure_cookie() -> None:
    with pytest.raises(ValidationError, match="AUTH_JWT_SECRET"):
        Settings(
            _env_file=None,
            APP_ENV="production",
            DATABASE_URL="postgresql+psycopg://u:p@db.evolv.example:5432/evolv",
        )

    with pytest.raises(ValidationError, match="AUTH_JWT_SECRET"):
        Settings(
            _env_file=None,
            APP_ENV="production",
            DATABASE_URL="postgresql+psycopg://u:p@db.evolv.example:5432/evolv",
            AUTH_JWT_SECRET="too-short",
        )

    with pytest.raises(ValidationError, match="AUTH_COOKIE_SECURE"):
        Settings(
            _env_file=None,
            APP_ENV="production",
            DATABASE_URL="postgresql+psycopg://u:p@db.evolv.example:5432/evolv",
            AUTH_JWT_SECRET="a" * 32,
            AUTH_COOKIE_SECURE=False,
            RATE_LIMIT_BACKEND="redis",
            REDIS_URL="redis://redis.evolv.example:6379/0",
        )

    prod = Settings(
        _env_file=None,
        APP_ENV="production",
        DATABASE_URL="postgresql+psycopg://u:p@db.evolv.example:5432/evolv",
        CORS_ORIGINS="https://app.evolv.example",
        AUTH_JWT_SECRET="strong-production-secret-32-chars-min",
        RATE_LIMIT_BACKEND="redis",
        REDIS_URL="redis://redis.evolv.example:6379/0",
    )
    assert prod.cookie_secure_flag is True
    assert prod.jwt_signing_key == "strong-production-secret-32-chars-min"


def test_cloud_postgres_url_prefixes_normalize_to_psycopg() -> None:
    s1 = Settings(_env_file=None, DATABASE_URL="postgres://u:p@db.neon.tech/evolv?sslmode=require")
    s2 = Settings(_env_file=None, DATABASE_URL="postgresql://u:p@db.neon.tech/evolv?sslmode=require")
    assert s1.DATABASE_URL == "postgresql+psycopg://u:p@db.neon.tech/evolv?sslmode=require"
    assert s2.DATABASE_URL == "postgresql+psycopg://u:p@db.neon.tech/evolv?sslmode=require"
