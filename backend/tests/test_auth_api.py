from __future__ import annotations

import uuid
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings
from app.database import Base, get_db
from app.main import create_app
from app.models.auth import UserSession
from app.models.user import User
from app.seeds.exercises import seed_exercises
from app.services.auth.rate_limiter import auth_rate_limiter


@pytest.fixture()
def auth_client() -> Generator[tuple[TestClient, sessionmaker[Session], Settings], None, None]:
    auth_rate_limiter.reset()
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _record) -> None:
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    with TestingSession() as db:
        seed_exercises(db)
        db.commit()

    cfg = Settings(
        _env_file=None,
        APP_ENV="test",
        CORS_ORIGINS="http://localhost:5173",
        AUTH_JWT_SECRET="api-test-jwt-secret-key-at-least-32-bytes",
        AUTH_REGISTER_MAX_ATTEMPTS=20,
        AUTH_LOGIN_MAX_ATTEMPTS=20,
        AUTH_REFRESH_MAX_ATTEMPTS=20,
    )
    app = create_app(cfg)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: cfg
    with TestClient(app) as client:
        yield client, TestingSession, cfg
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()
    auth_rate_limiter.reset()


def _csrf_headers(origin: str = "http://localhost:5173") -> dict[str, str]:
    return {"X-Requested-With": "EVOLV-SPA", "Origin": origin}


def test_register_login_me_and_duplicate_email_conflict(auth_client) -> None:
    client, TestingSession, cfg = auth_client

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "display_name": "Arnav",
            "email": "  Arnav.Athlete@EVOLV.Fit ",
            "password": "StrongPassword!123",
        },
    )
    assert reg.status_code == 201
    body = reg.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == 900
    assert body["user"]["email"] == "arnav.athlete@evolv.fit"
    assert body["user"]["is_email_verified"] is False
    assert "password_hash" not in body["user"]
    assert "refresh_token" not in body
    assert cfg.AUTH_COOKIE_NAME in client.cookies

    set_cookie = reg.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie or "samesite=lax" in set_cookie.lower()
    assert "Path=/api/v1/auth" in set_cookie

    # Duplicate email with different case -> 409
    dup = client.post(
        "/api/v1/auth/register",
        json={
            "display_name": "Other",
            "email": "ARNAV.ATHLETE@evolv.fit",
            "password": "StrongPassword!123",
        },
    )
    assert dup.status_code == 409

    # Login succeeds
    login_ok = client.post(
        "/api/v1/auth/login",
        json={"email": "arnav.athlete@evolv.fit", "password": "StrongPassword!123"},
    )
    assert login_ok.status_code == 200
    token = login_ok.json()["access_token"]

    # Wrong password and unknown email return identical generic 401
    bad_pw = client.post(
        "/api/v1/auth/login",
        json={"email": "arnav.athlete@evolv.fit", "password": "WrongPassword!"},
    )
    bad_email = client.post(
        "/api/v1/auth/login",
        json={"email": "missing@evolv.fit", "password": "WrongPassword!"},
    )
    assert bad_pw.status_code == 401
    assert bad_email.status_code == 401
    assert bad_pw.json()["detail"] == bad_email.json()["detail"]

    # GET /me requires Bearer token
    assert client.get("/api/v1/auth/me").status_code == 401
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "arnav.athlete@evolv.fit"

    # Inactive user rejected on login and /me
    with TestingSession() as db:
        user = db.scalar(select(User).where(User.email == "arnav.athlete@evolv.fit"))
        assert user is not None
        assert user.last_login_at is not None
        user.is_active = False
        db.commit()

    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": "arnav.athlete@evolv.fit", "password": "StrongPassword!123"},
        ).status_code
        == 403
    )


def test_csrf_refresh_rotation_replay_and_logout(auth_client) -> None:
    client, TestingSession, cfg = auth_client

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "display_name": "Riya",
            "email": "riya@evolv.fit",
            "password": "StrongPassword!123",
        },
    )
    assert reg.status_code == 201
    first_cookie = client.cookies.get(cfg.AUTH_COOKIE_NAME)
    assert first_cookie is not None

    # Missing X-Requested-With -> 403
    assert client.post("/api/v1/auth/refresh").status_code == 403
    # Untrusted origin (including prefix/substring spoofing) -> 403
    assert (
        client.post(
            "/api/v1/auth/refresh",
            headers=_csrf_headers("http://localhost:5173.evil.com"),
        ).status_code
        == 403
    )

    # Valid refresh rotates cookie and issues new access token
    ref = client.post("/api/v1/auth/refresh", headers=_csrf_headers())
    assert ref.status_code == 200
    second_cookie = client.cookies.get(cfg.AUTH_COOKIE_NAME)
    assert second_cookie is not None
    assert second_cookie != first_cookie
    second_token = ref.json()["access_token"]

    # Replay first_cookie -> 401 and revokes entire session family (invalidating second_cookie too)
    client.cookies.set(cfg.AUTH_COOKIE_NAME, first_cookie)
    replay = client.post("/api/v1/auth/refresh", headers=_csrf_headers())
    assert replay.status_code == 401

    client.cookies.set(cfg.AUTH_COOKIE_NAME, second_cookie)
    assert client.post("/api/v1/auth/refresh", headers=_csrf_headers()).status_code == 401
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {second_token}"}).status_code
        == 401
    )

    with TestingSession() as db:
        rows = list(db.scalars(select(UserSession)).all())
        assert len(rows) == 2
        assert all(r.revoked_at is not None for r in rows)

    # Login again cleanly and test logout
    client.cookies.clear()
    login2 = client.post(
        "/api/v1/auth/login",
        json={"email": "riya@evolv.fit", "password": "StrongPassword!123"},
    )
    tok2 = login2.json()["access_token"]
    logout_res = client.post("/api/v1/auth/logout", headers=_csrf_headers())
    assert logout_res.status_code == 204
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok2}"}).status_code
        == 401
    )
    # Idempotent logout when cookie missing/already revoked
    assert client.post("/api/v1/auth/logout", headers=_csrf_headers()).status_code == 204


def test_session_management_idor_and_revoke_all(auth_client) -> None:
    client, _TestingSession, _cfg = auth_client

    r1 = client.post(
        "/api/v1/auth/register",
        json={"display_name": "A", "email": "a@evolv.fit", "password": "StrongPassword!123"},
    )
    tok_a1 = r1.json()["access_token"]
    l2 = client.post(
        "/api/v1/auth/login",
        json={"email": "a@evolv.fit", "password": "StrongPassword!123"},
    )
    tok_a2 = l2.json()["access_token"]

    r_b = client.post(
        "/api/v1/auth/register",
        json={"display_name": "B", "email": "b@evolv.fit", "password": "StrongPassword!123"},
    )
    tok_b = r_b.json()["access_token"]

    sessions_a = client.get("/api/v1/auth/sessions", headers={"Authorization": f"Bearer {tok_a2}"})
    assert sessions_a.status_code == 200
    items = sessions_a.json()["items"]
    assert len(items) == 2
    assert sum(1 for item in items if item["is_current"]) == 1
    assert all("refresh_token_hash" not in item for item in items)

    other_session_id = next(item["id"] for item in items if not item["is_current"])
    # User B cannot revoke User A's session
    assert (
        client.delete(
            f"/api/v1/auth/sessions/{other_session_id}",
            headers={"Authorization": f"Bearer {tok_b}"},
        ).status_code
        == 404
    )

    # User A revokes individual session -> tok_a1 becomes invalid immediately
    assert (
        client.delete(
            f"/api/v1/auth/sessions/{other_session_id}",
            headers={"Authorization": f"Bearer {tok_a2}"},
        ).status_code
        == 204
    )
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_a1}"}).status_code
        == 401
    )
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_a2}"}).status_code
        == 200
    )

    # Revoke-all invalidates tok_a2 too
    assert (
        client.post(
            "/api/v1/auth/sessions/revoke-all",
            json={"keep_current": False},
            headers={"Authorization": f"Bearer {tok_a2}"},
        ).status_code
        == 204
    )
    assert (
        client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_a2}"}).status_code
        == 401
    )


def test_bearer_identity_beats_dev_header_and_isolates_user_data(auth_client) -> None:
    client, TestingSession, _cfg = auth_client

    a = client.post(
        "/api/v1/auth/register",
        json={"display_name": "A", "email": "iso-a@evolv.fit", "password": "StrongPassword!123"},
    ).json()
    b = client.post(
        "/api/v1/auth/register",
        json={"display_name": "B", "email": "iso-b@evolv.fit", "password": "StrongPassword!123"},
    ).json()

    # Even if X-Dev-User-Id points to User B, Bearer JWT for User A must win
    w_res = client.post(
        "/api/v1/workouts",
        json={"title": "User A Workout"},
        headers={
            "Authorization": f"Bearer {a['access_token']}",
            "X-Dev-User-Id": b["user"]["id"],
        },
    )
    assert w_res.status_code == 201
    workout_id = w_res.json()["id"]

    # User B cannot access User A's workout
    assert (
        client.get(
            f"/api/v1/workouts/{workout_id}",
            headers={"Authorization": f"Bearer {b['access_token']}"},
        ).status_code
        == 404
    )

    # In production mode, Bearer JWT works and X-Dev-User-Id is rejected with 401
    prod_cfg = Settings(
        _env_file=None,
        APP_ENV="production",
        DATABASE_URL="postgresql+psycopg://u:p@db.evolv.example:5432/evolv",
        CORS_ORIGINS="http://localhost:5173",
        AUTH_JWT_SECRET=_cfg.jwt_signing_key,
        RATE_LIMIT_BACKEND="redis",
        REDIS_URL="redis://localhost:6379/0",
    )
    prod_app = create_app(prod_cfg)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    prod_app.dependency_overrides[get_db] = _override_db
    prod_app.dependency_overrides[get_settings] = lambda: prod_cfg
    with TestClient(prod_app) as prod_client:
        assert (
            prod_client.get(
                "/api/v1/workouts/active",
                headers={"X-Dev-User-Id": a["user"]["id"]},
            ).status_code
            == 401
        )
        assert (
            prod_client.get(
                "/api/v1/workouts/active",
                headers={"Authorization": f"Bearer {a['access_token']}"},
            ).status_code
            == 200
        )


def test_rate_limiting_returns_429_and_ignores_untrusted_forwarded_for() -> None:
    auth_rate_limiter.reset()
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    cfg = Settings(
        _env_file=None,
        APP_ENV="test",
        AUTH_JWT_SECRET="rate-limit-jwt-secret-key-at-least-32-bytes",
        AUTH_LOGIN_MAX_ATTEMPTS=2,
        AUTH_REGISTER_MAX_ATTEMPTS=2,
        AUTH_REFRESH_MAX_ATTEMPTS=2,
        AUTH_TRUST_PROXY_HEADERS=False,
    )
    app = create_app(cfg)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: cfg

    with TestClient(app) as client:
        for idx in range(2):
            res = client.post(
                "/api/v1/auth/login",
                json={"email": f"u{idx}@evolv.fit", "password": "wrong"},
                headers={"X-Forwarded-For": f"10.0.0.{idx + 1}"},
            )
            assert res.status_code == 401

        # Spoofed X-Forwarded-For must NOT bypass IP rate limit when AUTH_TRUST_PROXY_HEADERS=False
        blocked = client.post(
            "/api/v1/auth/login",
            json={"email": "u99@evolv.fit", "password": "wrong"},
            headers={"X-Forwarded-For": "10.0.0.99"},
        )
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers

    Base.metadata.drop_all(engine)
    engine.dispose()
    auth_rate_limiter.reset()
