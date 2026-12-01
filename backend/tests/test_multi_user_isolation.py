from __future__ import annotations

from collections.abc import Generator
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import Base, get_db
from app.main import create_app
from app.seeds.exercises import seed_exercises
from app.services.auth.rate_limiter import auth_rate_limiter


@pytest.fixture()
def isolation_client() -> Generator[TestClient, None, None]:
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
        AUTH_JWT_SECRET="isolation-test-jwt-secret-at-least-32-bytes",
        AUTH_REGISTER_MAX_ATTEMPTS=20,
        AUTH_LOGIN_MAX_ATTEMPTS=20,
    )
    app = create_app(cfg)

    def _override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)
    engine.dispose()
    auth_rate_limiter.reset()


def test_full_two_user_data_isolation_matrix(isolation_client: TestClient) -> None:
    client = isolation_client

    # Public endpoints remain accessible without exposing user data
    assert client.get("/api/v1/health/live").status_code == 200
    assert client.get("/api/v1/exercises").status_code == 200

    # Register User A (plus second session) and User B
    reg_a = client.post(
        "/api/v1/auth/register",
        json={"display_name": "User A", "email": "usera@evolv.fit", "password": "PasswordA!123"},
    ).json()
    client.cookies.clear()
    login_a2 = client.post(
        "/api/v1/auth/login",
        json={"email": "usera@evolv.fit", "password": "PasswordA!123"},
    ).json()
    client.cookies.clear()
    reg_b = client.post(
        "/api/v1/auth/register",
        json={"display_name": "User B", "email": "userb@evolv.fit", "password": "PasswordB!123"},
    ).json()

    headers_a = {"Authorization": f"Bearer {reg_a['access_token']}"}
    headers_a2 = {"Authorization": f"Bearer {login_a2['access_token']}"}
    headers_b_spoof = {
        "Authorization": f"Bearer {reg_b['access_token']}",
        "X-Dev-User-Id": reg_a["user"]["id"],
    }

    # User A creates active workout, exercise, set, completes it
    w_a = client.post("/api/v1/workouts", json={"title": "A Chest Day"}, headers=headers_a).json()
    ex_a = client.post(
        f"/api/v1/workouts/{w_a['id']}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers_a,
    ).json()
    set_a = client.post(
        f"/api/v1/workouts/{w_a['id']}/exercises/{ex_a['id']}/sets",
        json={"repetitions": 5, "weight": 100.0, "is_completed": True},
        headers=headers_a,
    ).json()
    assert client.post(f"/api/v1/workouts/{w_a['id']}/complete", headers=headers_a).status_code == 200

    utc_today = datetime.now(timezone.utc).date().isoformat()

    # User A creates meal, target, and legacy migration
    meal_a = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": utc_today,
            "entries": [
                {
                    "food_name": "A Oats",
                    "quantity": 100,
                    "quantity_unit": "g",
                    "calories": 400,
                    "protein": 15,
                    "carbohydrates": 70,
                    "fats": 7,
                }
            ],
        },
        headers=headers_a,
    ).json()
    entry_a_id = meal_a["entries"][0]["id"]
    client.put(
        "/api/v1/nutrition/targets",
        json={"daily_calories": 2500, "protein_target": 180, "carbohydrates_target": 260, "fats_target": 70},
        headers=headers_a,
    )
    assert (
        client.post(
            "/api/v1/migrations/legacy-v1/import",
            json={
                "migration_id": "mig-a-001",
                "workout_history": [
                    {
                        "legacy_id": "leg-a-1",
                        "title": "A Legacy",
                        "status": "completed",
                        "started_at": datetime(2026, 11, 20, 10, 0, tzinfo=timezone.utc).isoformat(),
                        "completed_at": datetime(2026, 11, 20, 10, 30, tzinfo=timezone.utc).isoformat(),
                        "duration_seconds": 1800,
                        "exercises": [],
                    }
                ],
                "meals": [],
                "xp_events": [],
            },
            headers=headers_a,
        ).status_code
        == 200
    )

    # User B creates independent workout, meal, target, and migration
    w_b = client.post("/api/v1/workouts", json={"title": "B Leg Day"}, headers=headers_b_spoof).json()
    ex_b = client.post(
        f"/api/v1/workouts/{w_b['id']}/exercises",
        json={"exercise_id": "legs-back-squat"},
        headers=headers_b_spoof,
    ).json()
    client.post(
        f"/api/v1/workouts/{w_b['id']}/exercises/{ex_b['id']}/sets",
        json={"repetitions": 5, "weight": 140.0, "is_completed": True},
        headers=headers_b_spoof,
    )
    assert client.post(f"/api/v1/workouts/{w_b['id']}/complete", headers=headers_b_spoof).status_code == 200

    # Cross-user IDOR attempts by User B against User A's UUIDs must all fail with 404
    assert client.get(f"/api/v1/workouts/{w_a['id']}", headers=headers_b_spoof).status_code == 404
    assert (
        client.post(
            f"/api/v1/workouts/{w_a['id']}/exercises",
            json={"exercise_id": "chest-push-up"},
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/workouts/{w_a['id']}/exercises/{ex_a['id']}",
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/workouts/{w_a['id']}/exercises/{ex_a['id']}/sets",
            json={"repetitions": 10, "weight": 50.0, "is_completed": False},
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/v1/workouts/{w_a['id']}/exercises/{ex_a['id']}/sets/{set_a['id']}",
            json={"repetitions": 99},
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/workouts/{w_a['id']}/exercises/{ex_a['id']}/sets/{set_a['id']}",
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert client.post(f"/api/v1/workouts/{w_a['id']}/complete", headers=headers_b_spoof).status_code == 404
    assert client.post(f"/api/v1/workouts/{w_a['id']}/cancel", headers=headers_b_spoof).status_code == 404

    assert client.get(f"/api/v1/nutrition/meals/{meal_a['id']}", headers=headers_b_spoof).status_code == 404
    assert (
        client.patch(
            f"/api/v1/nutrition/meals/{meal_a['id']}",
            json={"notes": "hijack"},
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/nutrition/meals/{meal_a['id']}", headers=headers_b_spoof).status_code == 404
    assert (
        client.post(
            f"/api/v1/nutrition/meals/{meal_a['id']}/entries",
            json={
                "food_name": "Evil",
                "quantity": 1,
                "quantity_unit": "serving",
                "calories": 100,
                "protein": 1,
                "carbohydrates": 1,
                "fats": 1,
            },
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/v1/nutrition/meals/{meal_a['id']}/entries/{entry_a_id}",
            json={"food_name": "Hijacked"},
            headers=headers_b_spoof,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/nutrition/meals/{meal_a['id']}/entries/{entry_a_id}",
            headers=headers_b_spoof,
        ).status_code
        == 404
    )

    # Migration status & counts are strictly isolated
    mig_b_status = client.get(
        "/api/v1/migrations/legacy-v1/status?migration_id=mig-a-001",
        headers=headers_b_spoof,
    ).json()
    assert mig_b_status["completed"] is False
    assert mig_b_status["backend_workout_count"] == 1
    assert mig_b_status["backend_meal_count"] == 0

    # Dashboard, Progress, and XP isolation
    dash_b = client.get(
        f"/api/v1/dashboard/summary?date={utc_today}&tz=UTC",
        headers=headers_b_spoof,
    ).json()
    assert dash_b["display_name"] == "User B"
    assert dash_b["xp"]["total_xp"] == 10
    assert dash_b["workout_overview"]["most_recent_workout"]["title"] == "B Leg Day"
    assert dash_b["nutrition_overview"]["totals"]["calories"] == "0.0"

    prog_b = client.get(
        f"/api/v1/progress/workouts?start_date={utc_today}&end_date={utc_today}&interval=day&tz=UTC",
        headers=headers_b_spoof,
    ).json()
    assert prog_b["completed_workouts"] == 1
    assert Decimal(str(prog_b["total_volume_kg"])) == Decimal("700.0")

    # Session isolation: User B cannot list or revoke User A's sessions
    sessions_a = client.get("/api/v1/auth/sessions", headers=headers_a).json()["items"]
    assert len(sessions_a) == 2
    sessions_b = client.get("/api/v1/auth/sessions", headers=headers_b_spoof).json()["items"]
    assert len(sessions_b) == 1
    assert {s["id"] for s in sessions_a}.isdisjoint({s["id"] for s in sessions_b})

    assert (
        client.delete(
            f"/api/v1/auth/sessions/{sessions_a[0]['id']}",
            headers=headers_b_spoof,
        ).status_code
        == 404
    )

    # User B revoking all of User B's sessions does NOT affect User A's tokens
    assert (
        client.post(
            "/api/v1/auth/sessions/revoke-all",
            json={"keep_current": False},
            headers=headers_b_spoof,
        ).status_code
        == 204
    )
    assert client.get("/api/v1/auth/me", headers=headers_a).status_code == 200
    assert client.get("/api/v1/auth/me", headers=headers_a2).status_code == 200
