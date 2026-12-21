import os
from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_FALLBACK_JWT_SECRET = "evolv-dev-only-jwt-secret-not-for-production-use-32b"
_DEFAULT_DEV_DATABASE_URL = "postgresql+psycopg://postgres:postgres@localhost:5432/evolv"


class Settings(BaseSettings):
    """Environment-driven application configuration."""

    APP_NAME: str = Field(default="EVOLV API", min_length=1)
    APP_VERSION: str = Field(default="0.1.0", min_length=1)
    APP_ENV: Literal["development", "test", "production"] = "development"
    DEBUG: bool = False
    EXPOSE_API_DOCS: bool = False

    DATABASE_URL: str = Field(default=_DEFAULT_DEV_DATABASE_URL)
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=100)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=100)
    DB_POOL_RECYCLE_SECONDS: int = Field(default=1800, ge=60, le=7200)

    CORS_ORIGINS: str = Field(default="http://localhost:5173")

    AUTH_JWT_SECRET: str | None = Field(default=None)
    AUTH_JWT_ALGORITHM: Literal["HS256"] = "HS256"
    AUTH_JWT_ISSUER: str = Field(default="evolv-api", min_length=1)
    AUTH_JWT_AUDIENCE: str = Field(default="evolv-app", min_length=1)
    AUTH_ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, ge=1, le=60)
    AUTH_REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=30, ge=1, le=90)
    AUTH_COOKIE_NAME: str = Field(default="evolv_refresh", min_length=1)
    AUTH_COOKIE_SECURE: bool | None = Field(default=None)
    AUTH_COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    AUTH_COOKIE_DOMAIN: str | None = Field(default=None)

    RATE_LIMIT_BACKEND: Literal["memory", "redis"] = "memory"
    REDIS_URL: str | None = Field(default=None)
    RATE_LIMIT_FAIL_CLOSED: bool = True

    AUTH_RATE_LIMIT_WINDOW_SECONDS: int = Field(default=300, ge=10, le=3600)
    AUTH_LOGIN_MAX_ATTEMPTS: int = Field(default=10, ge=1, le=200)
    AUTH_REGISTER_MAX_ATTEMPTS: int = Field(default=5, ge=1, le=200)
    AUTH_REFRESH_MAX_ATTEMPTS: int = Field(default=30, ge=1, le=500)
    AUTH_TRUST_PROXY_HEADERS: bool = False

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("DATABASE_URL")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        cleaned = value.strip()
        if cleaned == _DEFAULT_DEV_DATABASE_URL:
            vercel_pg = (os.getenv("POSTGRES_URL") or "").strip()
            if vercel_pg:
                cleaned = vercel_pg
        if cleaned.startswith("postgres://"):
            cleaned = "postgresql+psycopg://" + cleaned[len("postgres://") :]
        elif cleaned.startswith("postgresql://"):
            cleaned = "postgresql+psycopg://" + cleaned[len("postgresql://") :]
        if not cleaned.startswith("postgresql+psycopg://"):
            raise ValueError(
                "DATABASE_URL must be a PostgreSQL connection URL "
                "(e.g. postgresql+psycopg://user:password@localhost:5432/evolv)."
            )
        return cleaned

    @model_validator(mode="after")
    def validate_production_and_security(self) -> "Settings":
        if self.AUTH_JWT_SECRET is not None:
            self.AUTH_JWT_SECRET = self.AUTH_JWT_SECRET.strip() or None
        if self.REDIS_URL is not None:
            self.REDIS_URL = self.REDIS_URL.strip() or None
        if self.AUTH_COOKIE_DOMAIN is not None:
            self.AUTH_COOKIE_DOMAIN = self.AUTH_COOKIE_DOMAIN.strip() or None

        if self.REDIS_URL is not None and not self.REDIS_URL.startswith(("redis://", "rediss://")):
            raise ValueError("REDIS_URL must start with redis:// or rediss://.")

        if self.RATE_LIMIT_BACKEND == "redis" and not self.REDIS_URL:
            raise ValueError("REDIS_URL must be configured when RATE_LIMIT_BACKEND='redis'.")

        if self.AUTH_COOKIE_SAMESITE == "none" and not self.cookie_secure_flag:
            raise ValueError("AUTH_COOKIE_SAMESITE='none' requires Secure cookies.")

        if self.APP_ENV == "production":
            if self.DEBUG:
                raise ValueError("DEBUG must be false in production.")
            if self.DATABASE_URL == _DEFAULT_DEV_DATABASE_URL:
                raise ValueError(
                    "DATABASE_URL must be explicitly configured in production (default dev URL forbidden)."
                )
            if not self.AUTH_JWT_SECRET or len(self.AUTH_JWT_SECRET) < 32:
                raise ValueError(
                    "AUTH_JWT_SECRET must be set to a strong secret (>= 32 chars) in production."
                )
            if self.AUTH_JWT_SECRET == _DEV_FALLBACK_JWT_SECRET:
                raise ValueError(
                    "Development fallback AUTH_JWT_SECRET is forbidden in production."
                )
            if self.AUTH_COOKIE_SECURE is False:
                raise ValueError("AUTH_COOKIE_SECURE cannot be false in production.")
            origins = self.cors_origins_list
            if not origins or any(o == "*" for o in origins):
                raise ValueError(
                    "CORS_ORIGINS must specify explicit origins (not empty or '*') in production."
                )
            if self.RATE_LIMIT_BACKEND != "redis" or not self.REDIS_URL:
                raise ValueError(
                    "Production requires RATE_LIMIT_BACKEND='redis' and a valid REDIS_URL."
                )
        elif self.AUTH_JWT_SECRET is not None and len(self.AUTH_JWT_SECRET) < 32:
            raise ValueError(
                "AUTH_JWT_SECRET must be at least 32 characters when explicitly configured."
            )
        return self

    @property
    def jwt_signing_key(self) -> str:
        """Return configured JWT secret, falling back only in non-production."""
        if self.AUTH_JWT_SECRET:
            return self.AUTH_JWT_SECRET
        if self.APP_ENV == "production":
            raise RuntimeError("AUTH_JWT_SECRET is missing in production.")
        return _DEV_FALLBACK_JWT_SECRET

    @property
    def cookie_secure_flag(self) -> bool:
        """Return whether auth cookies must carry the Secure flag."""
        if self.AUTH_COOKIE_SECURE is not None:
            return self.AUTH_COOKIE_SECURE
        return self.APP_ENV == "production"

    @property
    def cors_origins_list(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.CORS_ORIGINS.split(",")
            if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings loaded from environment / .env."""
    return Settings()
