from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import create_app
from app.models.user import User
from app.models.workout import WorkoutSession
from app.seeds.exercises import seed_exercises


@pytest.fixture()
def db_factory():
    """Isolated thread-safe SQLite in-memory database with foreign keys enabled."""
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    with TestingSession() as db:
        seed_exercises(db)
        user_a = User(display_name="Arnav", email="arnav@evolv.fit")
        user_b = User(display_name="Riya", email="riya@evolv.fit")
        db.add_all([user_a, user_b])
        db.commit()
        user_a_id = user_a.id
        user_b_id = user_b.id

    try:
        yield TestingSession, user_a_id, user_b_id
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def client(db_factory) -> Generator[TestClient, None, None]:
    TestingSession, _user_a_id, _user_b_id = db_factory
    app = create_app()

    def _override_get_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _headers(user_id: uuid.UUID) -> dict[str, str]:
    return {"X-Dev-User-Id": str(user_id)}


def test_dashboard_empty_user_state(client: TestClient, db_factory) -> None:
    _, user_a_id, _ = db_factory
    resp = client.get(
        "/api/v1/dashboard/summary?date=2026-12-01",
        headers=_headers(user_a_id),
    )
    assert resp.status_code == 200
    data = resp.json()

    assert data["display_name"] == "Arnav"
    assert data["date"] == "2026-12-01"
    assert data["xp"]["total_xp"] == 0
    assert data["xp"]["current_level"] == 1
    assert data["workout_overview"] == {
        "total_completed_workouts": 0,
        "workouts_completed_today": 0,
        "workouts_completed_this_week": 0,
        "completed_today": False,
        "total_training_duration_seconds": 0,
        "most_recent_workout": None,
    }
    assert data["nutrition_overview"]["targets"]["has_targets"] is False
    assert data["nutrition_overview"]["target_progress"] == {
        "calories_percent": None,
        "protein_percent": None,
        "carbohydrates_percent": None,
        "fats_percent": None,
    }
    assert len(data["workout_trend"]) == 7
    assert len(data["nutrition_trend"]) == 7
    assert data["recent_activity"] == []


def test_dashboard_excludes_active_and_cancelled_workouts_and_isolates_users(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    # 1. Completed workout for User A today (in UTC, matching tz=UTC default)
    today_str = datetime.now(timezone.utc).date().isoformat()
    w1 = client.post("/api/v1/workouts", json={"title": "Push"}, headers=headers_a).json()["id"]
    ex1 = client.post(
        f"/api/v1/workouts/{w1}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers_a,
    ).json()["id"]
    client.post(
        f"/api/v1/workouts/{w1}/exercises/{ex1}/sets",
        json={"repetitions": 10, "weight": "80.00", "is_completed": True},
        headers=headers_a,
    )
    client.post(
        f"/api/v1/workouts/{w1}/exercises/{ex1}/sets",
        json={"repetitions": 10, "weight": "100.00", "is_completed": False},
        headers=headers_a,
    )
    client.post(f"/api/v1/workouts/{w1}/complete", headers=headers_a)

    # 2. Cancelled workout and active workout for User A (must be excluded)
    w2 = client.post("/api/v1/workouts", json={"title": "Cancelled"}, headers=headers_a).json()["id"]
    client.post(f"/api/v1/workouts/{w2}/cancel", headers=headers_a)
    client.post("/api/v1/workouts", json={"title": "Still Active"}, headers=headers_a)

    # 3. Completed workout for User B (must not leak to User A)
    wb = client.post("/api/v1/workouts", json={"title": "User B"}, headers=headers_b).json()["id"]
    exb = client.post(
        f"/api/v1/workouts/{wb}/exercises",
        json={"exercise_id": "legs-back-squat"},
        headers=headers_b,
    ).json()["id"]
    client.post(
        f"/api/v1/workouts/{wb}/exercises/{exb}/sets",
        json={"repetitions": 5, "weight": "120.00", "is_completed": True},
        headers=headers_b,
    )
    client.post(f"/api/v1/workouts/{wb}/complete", headers=headers_b)

    # 4. Nutrition for User A across 2 categories + targets
    client.put(
        "/api/v1/nutrition/targets",
        json={
            "daily_calories": "2000.00",
            "protein_target": "150.00",
            "carbohydrates_target": None,
            "fats_target": None,
        },
        headers=headers_a,
    )
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": today_str,
            "entries": [
                {
                    "food_name": "Oats",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "500",
                    "protein": "30",
                    "carbohydrates": "60",
                    "fats": "10",
                }
            ],
        },
        headers=headers_a,
    )
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": today_str,
            "entries": [
                {
                    "food_name": "Chicken Bowl",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "500",
                    "protein": "45",
                    "carbohydrates": "50",
                    "fats": "12",
                }
            ],
        },
        headers=headers_a,
    )

    summary = client.get(
        f"/api/v1/dashboard/summary?date={today_str}&activity_limit=2",
        headers=headers_a,
    ).json()

    # Workout overview
    wo = summary["workout_overview"]
    assert wo["total_completed_workouts"] == 1
    assert wo["workouts_completed_today"] == 1
    assert wo["completed_today"] is True
    assert wo["most_recent_workout"]["id"] == w1
    assert wo["most_recent_workout"]["total_volume_kg"] == "800.0"

    # Nutrition overview
    no = summary["nutrition_overview"]
    assert no["totals"]["calories"] == "1000.0"
    assert no["totals"]["protein"] == "75.0"
    assert no["target_progress"] == {
        "calories_percent": 50.0,
        "protein_percent": 50.0,
        "carbohydrates_percent": None,
        "fats_percent": None,
    }

    # XP consistency (10 + 2 + 2 = 14 XP)
    assert summary["xp"]["total_xp"] == 14

    # Recent activity limited to 2, newest-first, no duplicates
    assert len(summary["recent_activity"]) == 2
    assert len({item["id"] for item in summary["recent_activity"]}) == 2
    assert all(
        item["event_type"] in ("workout_completed", "meal_logged")
        for item in summary["recent_activity"]
    )
    with TestingSession() as db:
        assert db.get(WorkoutSession, uuid.UUID(wb)) is not None


def test_dashboard_invalid_timezone_and_db_error(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    bad_tz = client.get(
        "/api/v1/dashboard/summary?tz=Mars/Olympus",
        headers=_headers(user_a_id),
    )
    assert bad_tz.status_code == 422

    app = create_app()

    class _FailingSession:
        def get(self, model, key):
            if model is User and key == user_a_id:
                return User(id=user_a_id, display_name="Arnav")
            return None

        def scalar(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@db/evolv"))

        def rollback(self) -> None:
            pass

    def _override_db():
        yield _FailingSession()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as failing_client:
        resp = failing_client.get(
            "/api/v1/dashboard/summary",
            headers=_headers(user_a_id),
        )
    assert resp.status_code == 503
    assert resp.json() == {"detail": "Database is currently unavailable."}
    assert "secret" not in resp.text
