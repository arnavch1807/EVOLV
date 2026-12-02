from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings
from app.database import Base, get_db
from app.main import create_app
from app.models.user import User
from app.models.workout import Exercise, WorkoutSession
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


def test_dev_user_dependency_validation(client: TestClient, db_factory) -> None:
    _, user_a_id, _ = db_factory

    assert client.get("/api/v1/workouts/active").status_code == 401
    assert (
        client.get(
            "/api/v1/workouts/active",
            headers={"X-Dev-User-Id": "not-a-uuid"},
        ).status_code
        == 400
    )
    assert (
        client.get(
            "/api/v1/workouts/active",
            headers={"X-Dev-User-Id": str(uuid.uuid4())},
        ).status_code
        == 401
    )

    # Production mode must never expose dev user resolution
    prod_settings = Settings(
        APP_ENV="production",
        DATABASE_URL="postgresql+psycopg://u:p@localhost:5432/evolv",
        AUTH_JWT_SECRET="test-production-jwt-secret-32-chars-minimum",
        RATE_LIMIT_BACKEND="redis",
        REDIS_URL="redis://localhost:6379/0",
    )
    app = create_app(prod_settings)
    app.dependency_overrides[get_settings] = lambda: prod_settings
    with TestClient(app) as prod_client:
        resp = prod_client.get("/api/v1/workouts/active", headers=_headers(user_a_id))
        assert resp.status_code == 401


def test_start_workout_get_active_and_prevent_duplicate_active(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    # No active workout initially
    empty_active = client.get("/api/v1/workouts/active", headers=headers)
    assert empty_active.status_code == 200
    assert empty_active.json() == {"active_workout": None}

    # Start workout
    created = client.post(
        "/api/v1/workouts",
        json={"title": "Push Day"},
        headers=headers,
    )
    assert created.status_code == 201
    workout = created.json()
    assert workout["title"] == "Push Day"
    assert workout["status"] == "active"
    assert workout["exercises"] == []
    assert workout["completed_at"] is None

    # Active endpoint returns it
    active = client.get("/api/v1/workouts/active", headers=headers)
    assert active.status_code == 200
    assert active.json()["active_workout"]["id"] == workout["id"]

    # Starting a second active workout for the same user returns 409 Conflict
    dup = client.post(
        "/api/v1/workouts",
        json={"title": "Another Session"},
        headers=headers,
    )
    assert dup.status_code == 409


def test_exercise_management_and_catalogue_preservation(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    workout_id = client.post(
        "/api/v1/workouts",
        json={"title": "Upper"},
        headers=headers,
    ).json()["id"]

    # Unknown exercise rejected
    unknown = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "non-existent-slug"},
        headers=headers,
    )
    assert unknown.status_code == 404

    # Add two exercises
    ex1 = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers,
    )
    ex2 = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-push-up"},
        headers=headers,
    )
    assert ex1.status_code == 201
    assert ex2.status_code == 201
    assert ex1.json()["position"] == 0
    assert ex2.json()["position"] == 1
    assert ex2.json()["is_bodyweight"] is True

    # Duplicate exercise in same workout rejected (matching frontend ExercisePickerModal)
    dup_ex = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers,
    )
    assert dup_ex.status_code == 409

    # Remove first exercise -> remaining exercise re-indexed to position 0
    del_resp = client.delete(
        f"/api/v1/workouts/{workout_id}/exercises/{ex1.json()['id']}",
        headers=headers,
    )
    assert del_resp.status_code == 204

    detail = client.get(f"/api/v1/workouts/{workout_id}", headers=headers).json()
    assert len(detail["exercises"]) == 1
    assert detail["exercises"][0]["id"] == ex2.json()["id"]
    assert detail["exercises"][0]["position"] == 0

    # Catalogue entry is untouched
    with TestingSession() as db:
        assert db.get(Exercise, "chest-barbell-bench") is not None


def test_sets_lifecycle_bodyweight_and_completion(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    workout_id = client.post(
        "/api/v1/workouts",
        json={"title": "Chest & Core"},
        headers=headers,
    ).json()["id"]

    bench_ex_id = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers,
    ).json()["id"]
    pushup_ex_id = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-push-up"},
        headers=headers,
    ).json()["id"]

    # Add multiple sets + bodyweight null-weight set
    s1 = client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets",
        json={"repetitions": 10, "weight": "60.00", "is_completed": False},
        headers=headers,
    ).json()
    s2 = client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets",
        json={"repetitions": 8, "weight": "70.00", "is_completed": False},
        headers=headers,
    ).json()
    s3 = client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets",
        json={"repetitions": 6, "weight": "80.00", "is_completed": False},
        headers=headers,
    ).json()
    bw_set = client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{pushup_ex_id}/sets",
        json={"repetitions": 20, "weight": None, "is_completed": True},
        headers=headers,
    ).json()

    assert [s1["set_number"], s2["set_number"], s3["set_number"]] == [1, 2, 3]
    assert bw_set["weight"] is None

    # Update set weight, reps, and toggle completed on/off
    patched = client.patch(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets/{s1['id']}",
        json={"weight": "65.00", "repetitions": 12, "is_completed": True},
        headers=headers,
    )
    assert patched.status_code == 200
    assert patched.json()["weight"] == "65.00"
    assert patched.json()["repetitions"] == 12
    assert patched.json()["is_completed"] is True

    # Undo completion
    uncompleted = client.patch(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets/{s1['id']}",
        json={"is_completed": False},
        headers=headers,
    )
    assert uncompleted.status_code == 200
    assert uncompleted.json()["is_completed"] is False
    assert uncompleted.json()["weight"] == "65.00"  # unchanged field preserved

    # Re-complete s1, delete s2 -> s3 renumbers to set_number 2
    client.patch(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets/{s1['id']}",
        json={"is_completed": True},
        headers=headers,
    )
    del_set = client.delete(
        f"/api/v1/workouts/{workout_id}/exercises/{bench_ex_id}/sets/{s2['id']}",
        headers=headers,
    )
    assert del_set.status_code == 204

    detail = client.get(f"/api/v1/workouts/{workout_id}", headers=headers).json()
    bench_sets = detail["exercises"][0]["sets"]
    assert [s["set_number"] for s in bench_sets] == [1, 2]

    # Complete workout
    completed = client.post(
        f"/api/v1/workouts/{workout_id}/complete",
        headers=headers,
    )
    assert completed.status_code == 200
    comp_data = completed.json()
    assert comp_data["status"] == "completed"
    assert comp_data["completed_at"] is not None
    assert comp_data["duration_seconds"] >= 0
    assert comp_data["completed_sets"] == 2  # s1 (12x65=780) + bw_set (20x0=0)
    assert comp_data["total_volume_kg"] == 780.0

    # Duplicate completion and editing completed workout are rejected (409)
    assert (
        client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/v1/workouts/{workout_id}/exercises",
            json={"exercise_id": "back-pull-up"},
            headers=headers,
        ).status_code
        == 409
    )


def test_invalid_completion_and_cancellation_rules(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    workout_id = client.post(
        "/api/v1/workouts",
        json={"title": "Validation Test"},
        headers=headers,
    ).json()["id"]

    # 0 exercises -> 400
    assert (
        client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers).status_code
        == 400
    )

    ex_id = client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "legs-back-squat"},
        headers=headers,
    ).json()["id"]

    # Add uncompleted set -> 0 completed sets -> 400
    set_id = client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{ex_id}/sets",
        json={"repetitions": 0, "weight": "100.00", "is_completed": False},
        headers=headers,
    ).json()["id"]
    assert (
        client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers).status_code
        == 400
    )

    # Completed set with 0 reps -> 400
    client.patch(
        f"/api/v1/workouts/{workout_id}/exercises/{ex_id}/sets/{set_id}",
        json={"is_completed": True},
        headers=headers,
    )
    assert (
        client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers).status_code
        == 400
    )

    # Cancel active workout
    cancelled = client.post(f"/api/v1/workouts/{workout_id}/cancel", headers=headers)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"

    # Editing or completing cancelled workout returns 409
    assert (
        client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/v1/workouts/{workout_id}/exercises/{ex_id}/sets",
            json={"repetitions": 5, "weight": "100.00"},
            headers=headers,
        ).status_code
        == 409
    )
    # Cancelled workout is not active and not in completed history
    assert client.get("/api/v1/workouts/active", headers=headers).json()["active_workout"] is None
    assert client.get("/api/v1/workouts", headers=headers).json()["total"] == 0


def test_ownership_isolation_and_cross_workout_rejection(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    w_a = client.post("/api/v1/workouts", json={"title": "A1"}, headers=headers_a).json()["id"]
    w_b = client.post("/api/v1/workouts", json={"title": "B1"}, headers=headers_b).json()["id"]

    ex_a = client.post(
        f"/api/v1/workouts/{w_a}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers_a,
    ).json()["id"]
    ex_b = client.post(
        f"/api/v1/workouts/{w_b}/exercises",
        json={"exercise_id": "legs-back-squat"},
        headers=headers_b,
    ).json()["id"]
    set_b = client.post(
        f"/api/v1/workouts/{w_b}/exercises/{ex_b}/sets",
        json={"repetitions": 5, "weight": "100.00"},
        headers=headers_b,
    ).json()["id"]

    # User A cannot see or mutate User B's workout (404 without leaking)
    assert client.get(f"/api/v1/workouts/{w_b}", headers=headers_a).status_code == 404
    assert client.post(f"/api/v1/workouts/{w_b}/cancel", headers=headers_a).status_code == 404

    # Cross-workout exercise/set mismatch rejected even for same user
    w_a2_setup = client.post(f"/api/v1/workouts/{w_a}/cancel", headers=headers_a)
    assert w_a2_setup.status_code == 200
    w_a2 = client.post("/api/v1/workouts", json={"title": "A2"}, headers=headers_a).json()["id"]
    assert (
        client.post(
            f"/api/v1/workouts/{w_a2}/exercises/{ex_a}/sets",
            json={"repetitions": 8},
            headers=headers_a,
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/v1/workouts/{w_a2}/exercises/{ex_b}/sets/{set_b}",
            json={"repetitions": 8},
            headers=headers_a,
        ).status_code
        == 404
    )


def test_workout_history_ordering_pagination_and_date_filters(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    base_time = datetime(2026, 11, 28, 10, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        for idx in range(3):
            completed_at = base_time + timedelta(days=idx)
            db.add(
                WorkoutSession(
                    user_id=user_a_id,
                    title=f"Session {idx + 1}",
                    status="completed",
                    started_at=completed_at - timedelta(minutes=45),
                    completed_at=completed_at,
                    duration_seconds=2700,
                )
            )
        db.commit()

    page_1 = client.get("/api/v1/workouts?limit=2&offset=0", headers=headers).json()
    page_2 = client.get("/api/v1/workouts?limit=2&offset=2", headers=headers).json()

    assert page_1["total"] == 3
    assert [item["title"] for item in page_1["items"]] == ["Session 3", "Session 2"]
    assert [item["title"] for item in page_2["items"]] == ["Session 1"]

    filtered = client.get(
        "/api/v1/workouts?start_date=2026-11-29&end_date=2026-11-29",
        headers=headers,
    ).json()
    assert filtered["total"] == 1
    assert filtered["items"][0]["title"] == "Session 2"

    invalid_dates = client.get(
        "/api/v1/workouts?start_date=2026-11-30&end_date=2026-11-28",
        headers=headers,
    )
    assert invalid_dates.status_code == 400


def test_database_failure_rolls_back_and_returns_safe_503(db_factory) -> None:
    _, user_a_id, _ = db_factory
    app = create_app()
    rollback_called = False

    class _FailingSession:
        def get(self, model, key):
            if model is User and key == user_a_id:
                return User(id=user_a_id, display_name="Arnav")
            return None

        def scalar(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@db/evolv"))

        def rollback(self) -> None:
            nonlocal rollback_called
            rollback_called = True

    def _override_db():
        yield _FailingSession()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as failing_client:
        resp = failing_client.get("/api/v1/workouts/active", headers=_headers(user_a_id))

    assert resp.status_code == 503
    assert resp.json() == {"detail": "Database is currently unavailable."}
    assert "secret" not in resp.text
    assert rollback_called is True
