from __future__ import annotations

import json
import logging

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from redis.exceptions import RedisError

from app.config import Settings
from app.database import get_db
from app.logging_config import JsonLogFormatter, request_id_ctx
from app.main import create_app
from app.services.auth.rate_limiter import (
    RedisSlidingWindowRateLimiter,
    get_rate_limiter,
)


def _valid_prod_kwargs(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "_env_file": None,
        "APP_ENV": "production",
        "DATABASE_URL": "postgresql+psycopg://evolv:secret@db.evolv.example:5432/evolv",
        "CORS_ORIGINS": "https://app.evolv.example",
        "AUTH_JWT_SECRET": "prod-secret-key-at-least-32-chars-long",
        "RATE_LIMIT_BACKEND": "redis",
        "REDIS_URL": "rediss://:pass@redis.evolv.example:6379/0",
    }
    base.update(overrides)
    return base


def test_production_config_enforces_hardening_rules() -> None:
    # Default localhost DATABASE_URL rejected in production
    with pytest.raises(ValidationError, match="DATABASE_URL"):
        Settings(
            **{
                **_valid_prod_kwargs(),
                "DATABASE_URL": "postgresql+psycopg://postgres:postgres@localhost:5432/evolv",
            }
        )

    # DEBUG=True rejected in production
    with pytest.raises(ValidationError, match="DEBUG"):
        Settings(**_valid_prod_kwargs(DEBUG=True))

    # Wildcard CORS rejected in production
    with pytest.raises(ValidationError, match="CORS_ORIGINS"):
        Settings(**_valid_prod_kwargs(CORS_ORIGINS="*"))

    # In-memory rate limiting rejected in production
    with pytest.raises(ValidationError, match="RATE_LIMIT_BACKEND"):
        Settings(**_valid_prod_kwargs(RATE_LIMIT_BACKEND="memory", REDIS_URL=None))

    # SameSite=None requires Secure cookies
    with pytest.raises(ValidationError, match="AUTH_COOKIE_SAMESITE"):
        Settings(
            _env_file=None,
            APP_ENV="development",
            AUTH_COOKIE_SAMESITE="none",
            AUTH_COOKIE_SECURE=False,
        )

    # postgres:// prefix normalized to postgresql+psycopg://
    normalized = Settings(
        **_valid_prod_kwargs(DATABASE_URL="postgres://u:p@db.evolv.example:5432/evolv")
    )
    assert normalized.DATABASE_URL == "postgresql+psycopg://u:p@db.evolv.example:5432/evolv"


def test_production_disables_docs_and_emits_request_id_and_safe_500() -> None:
    prod_cfg = Settings(**_valid_prod_kwargs())
    app = create_app(prod_cfg)

    @app.get("/api/v1/_boom")
    def _boom() -> None:
        raise RuntimeError("sensitive internal detail")

    with TestClient(app) as client:
        assert client.get("/docs").status_code == 404
        assert client.get("/openapi.json").status_code == 404

        live = client.get("/api/v1/health/live", headers={"X-Request-ID": "req-12345678"})
        assert live.status_code == 200
        assert live.headers["X-Request-ID"] == "req-12345678"

        err = client.get("/api/v1/_boom")
        assert err.status_code == 500
        assert "X-Request-ID" in err.headers
        assert err.json()["request_id"] == err.headers["X-Request-ID"]
        assert "sensitive internal detail" not in err.text


def test_structured_json_log_formatter() -> None:
    formatter = JsonLogFormatter()
    token = request_id_ctx.set("corr-abc12345")
    try:
        record = logging.LogRecord(
            name="evolv.http",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="POST /api/v1/auth/login -> 200 (12.4ms)",
            args=(),
            exc_info=None,
        )
        parsed = json.loads(formatter.format(record))
        assert parsed["level"] == "INFO"
        assert parsed["logger"] == "evolv.http"
        assert parsed["request_id"] == "corr-abc12345"
        assert "timestamp" in parsed
    finally:
        request_id_ctx.reset(token)


def test_redis_rate_limiter_enforces_limits_and_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    limiter = RedisSlidingWindowRateLimiter("redis://localhost:6379/0", fail_closed=True)

    calls = 0

    def _fake_script(*, keys, args):
        nonlocal calls
        calls += 1
        assert keys == ["evolv:rl:login:ip:1.2.3.4"]
        assert len(args) == 4
        return [1, 0] if calls <= 2 else [0, 42]

    monkeypatch.setattr(limiter, "_script", _fake_script)
    limiter.check("login:ip:1.2.3.4", max_attempts=2, window_seconds=60)
    limiter.check("login:ip:1.2.3.4", max_attempts=2, window_seconds=60)
    with pytest.raises(HTTPException) as exc_info:
        limiter.check("login:ip:1.2.3.4", max_attempts=2, window_seconds=60)
    assert exc_info.value.status_code == 429
    assert exc_info.value.headers["Retry-After"] == "42"

    # Fail closed on Redis outage -> 503
    def _redis_down(*, keys, args):
        raise RedisError("Connection refused")

    monkeypatch.setattr(limiter, "_script", _redis_down)
    with pytest.raises(HTTPException) as down_exc:
        limiter.check("login:ip:1.2.3.4", max_attempts=2, window_seconds=60)
    assert down_exc.value.status_code == 503


def test_readiness_checks_redis_when_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    prod_cfg = Settings(**_valid_prod_kwargs())
    app = create_app(prod_cfg)

    class _FakeDb:
        def execute(self, _stmt):
            return 1

    app.dependency_overrides[get_db] = lambda: _FakeDb()

    class _DownLimiter:
        def ping(self) -> bool:
            return False

    class _UpLimiter:
        def ping(self) -> bool:
            return True

    monkeypatch.setattr("app.routers.health.get_rate_limiter", lambda _s: _DownLimiter())
    with TestClient(app) as client:
        assert client.get("/api/v1/health/live").status_code == 200
        down = client.get("/api/v1/health/ready")
        assert down.status_code == 503
        assert down.json() == {"status": "unavailable", "database": "connected", "redis": "disconnected"}

    monkeypatch.setattr("app.routers.health.get_rate_limiter", lambda _s: _UpLimiter())
    with TestClient(app) as client:
        up = client.get("/api/v1/health/ready")
        assert up.status_code == 200
        assert up.json() == {"status": "ready", "database": "connected", "redis": "connected"}

    assert get_rate_limiter(Settings(_env_file=None, APP_ENV="test")) is not None
