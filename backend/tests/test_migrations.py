from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings
from app.database import Base, get_db
from app.main import create_app
from app.models.migration import LegacyMigrationRecord
from app.models.nutrition import Meal, MealEntry
from app.models.user import User
from app.models.workout import WorkoutSession
from app.models.xp import XPLedger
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


def _sample_payload(migration_id: str = "mig-legacy-v1-001") -> dict:
    return {
        "migration_id": migration_id,
        "format_version": "legacy-v1",
        "active_workout": {
            "legacy_id": "workout-active-1",
            "title": "Evening Session",
            "status": "active",
            "started_at": "2026-12-01T10:00:00Z",
            "exercises": [
                {
                    "legacy_id": "ex-active-1",
                    "exercise_id": "chest-push-up",
                    "name": "Push-Up",
                    "muscle_group": "Chest",
                    "is_bodyweight": True,
                    "sets": [
                        {
                            "legacy_id": "set-active-1",
                            "set_number": 1,
                            "repetitions": 15,
                            "weight_kg": "0.00",
                            "is_completed": True,
                        }
                    ],
                }
            ],
        },
        "workout_history": [
            {
                "legacy_id": "workout-hist-1",
                "title": "Push Day",
                "status": "completed",
                "started_at": "2026-11-29T09:00:00Z",
                "completed_at": "2026-11-29T09:45:00Z",
                "duration_seconds": 2700,
                "exercises": [
                    {
                        "legacy_id": "ex-hist-1",
                        "exercise_id": "chest-barbell-bench",
                        "name": "Barbell Bench Press",
                        "muscle_group": "Chest",
                        "is_bodyweight": False,
                        "sets": [
                            {
                                "legacy_id": "set-hist-1",
                                "set_number": 1,
                                "repetitions": 10,
                                "weight_kg": "80.00",
                                "is_completed": True,
                            }
                        ],
                    },
                    {
                        "legacy_id": "ex-hist-missing",
                        "exercise_id": "removed-custom-exercise",
                        "name": "Custom Cable Press",
                        "muscle_group": "Chest",
                        "is_bodyweight": False,
                        "sets": [
                            {
                                "legacy_id": "set-hist-2",
                                "set_number": 1,
                                "repetitions": 12,
                                "weight_kg": "25.00",
                                "is_completed": True,
                            }
                        ],
                    },
                ],
            }
        ],
        "meals": [
            {
                "legacy_id": "meal-1",
                "category": "Breakfast",
                "meal_date": "2026-11-29",
                "logged_at": "2026-11-29T08:00:00Z",
                "notes": "Pre-workout",
                "entries": [
                    {
                        "legacy_id": "food-1",
                        "food_name": "Black Coffee",
                        "quantity": "1.00",
                        "quantity_unit": "serving",
                        "calories": "0.00",
                        "protein": "0.00",
                        "carbohydrates": "0.00",
                        "fats": "0.00",
                    }
                ],
            }
        ],
        "nutrition_targets": {
            "daily_calories": "2400.00",
            "protein_target": "180.00",
            "carbohydrates_target": None,
            "fats_target": "70.00",
        },
        "xp_events": [
            {
                "legacy_id": "workout:workout-hist-1",
                "event_type": "workout_completed",
                "xp_amount": 10,
                "source_key": "workout-hist-1",
                "description": "Completed workout: Push Day",
                "activity_at": "2026-11-29T09:45:00Z",
                "awarded_at": "2026-11-29T09:45:05Z",
            },
            {
                "legacy_id": "meal:2026-11-29:Breakfast",
                "event_type": "meal_logged",
                "xp_amount": 2,
                "source_key": "2026-11-29:Breakfast",
                "description": "Logged Breakfast (2026-11-29)",
                "activity_at": "2026-11-29T08:00:00Z",
                "awarded_at": "2026-11-29T08:00:05Z",
            },
            {
                "legacy_id": "workout:orphaned-id",
                "event_type": "workout_completed",
                "xp_amount": 10,
                "source_key": "orphaned-id",
                "description": "Orphaned",
                "activity_at": "2026-11-28T08:00:00Z",
                "awarded_at": "2026-11-28T08:00:05Z",
            },
        ],
    }


def test_complete_legacy_import_preserves_timestamps_bodyweight_zero_macros_and_xp(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, user_b_id = db_factory
    headers = _headers(user_a_id)

    resp = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=_sample_payload(),
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "completed"
    assert data["idempotent_replay"] is False
    assert data["imported_workouts"] == 1
    assert data["imported_active_workout"] is True
    assert data["imported_meals"] == 1
    assert data["imported_meal_entries"] == 1
    assert data["imported_targets"] is True
    assert data["imported_xp_events"] == 2
    assert len(data["skipped_items"]) == 1
    assert data["skipped_items"][0]["legacy_id"] == "workout:orphaned-id"

    # Verify bodyweight set stored as NULL weight, zero macros preserved, and XP timestamps preserved
    with TestingSession() as db:
        active = db.scalar(
            select(WorkoutSession).where(
                WorkoutSession.user_id == user_a_id,
                WorkoutSession.status == "active",
            )
        )
        assert active is not None
        assert active.exercises[0].sets[0].weight is None

        entry = db.scalar(select(MealEntry))
        assert entry is not None
        assert entry.calories == 0

        ledger_rows = db.scalars(
            select(XPLedger).where(XPLedger.user_id == user_a_id)
        ).all()
        assert len(ledger_rows) == 2
        assert sum(r.xp_amount for r in ledger_rows) == 12
        # Original awarded_at preserved
        workout_xp = next(r for r in ledger_rows if r.event_type == "workout_completed")
        assert workout_xp.created_at.replace(tzinfo=timezone.utc) == datetime(
            2026, 11, 29, 9, 45, 5, tzinfo=timezone.utc
        )

    # Verify status endpoint and user isolation
    status_a = client.get(
        "/api/v1/migrations/legacy-v1/status?migration_id=mig-legacy-v1-001",
        headers=headers,
    ).json()
    assert status_a["completed"] is True
    assert status_a["backend_workout_count"] == 1
    assert status_a["backend_has_active_workout"] is True
    assert status_a["backend_total_xp"] == 12

    status_b = client.get(
        "/api/v1/migrations/legacy-v1/status",
        headers=_headers(user_b_id),
    ).json()
    assert status_b["completed"] is False
    assert status_b["backend_total_xp"] == 0


def test_idempotent_replay_and_payload_mismatch_conflict(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)
    payload = _sample_payload("mig-replay-001")

    first = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=payload,
        headers=headers,
    )
    assert first.status_code == 200
    assert first.json()["idempotent_replay"] is False

    # Retry with same migration_id + identical payload -> idempotent replay, no duplicates!
    replay = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=payload,
        headers=headers,
    )
    assert replay.status_code == 200
    assert replay.json()["idempotent_replay"] is True
    assert replay.json()["workout_id_map"] == first.json()["workout_id_map"]
    assert client.get("/api/v1/xp/summary", headers=headers).json()["total_xp"] == 12

    # Same migration_id with modified payload -> 409 Conflict
    mutated = _sample_payload("mig-replay-001")
    mutated["workout_history"][0]["title"] = "Modified Title"
    conflict = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=mutated,
        headers=headers,
    )
    assert conflict.status_code == 409


def test_existing_backend_conflicts_are_never_overwritten(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    # Pre-create active workout, conflicting Breakfast on 2026-11-29, and different targets
    client.post("/api/v1/workouts", json={"title": "Live Session"}, headers=headers)
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-11-29",
            "entries": [
                {
                    "food_name": "Existing Toast",
                    "quantity": "2",
                    "quantity_unit": "piece",
                    "calories": "160",
                    "protein": "6",
                    "carbohydrates": "30",
                    "fats": "2",
                }
            ],
        },
        headers=headers,
    )
    client.put(
        "/api/v1/nutrition/targets",
        json={"daily_calories": "2000.00"},
        headers=headers,
    )

    resp = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=_sample_payload("mig-conflict-001"),
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["imported_active_workout"] is False
    assert data["imported_meals"] == 0
    assert data["imported_targets"] is False

    conflict_types = {
        (item["entity_type"], item["status"]) for item in data["skipped_items"]
    }
    assert ("active_workout", "conflict") in conflict_types
    assert ("meal", "conflict") in conflict_types
    assert ("nutrition_targets", "conflict") in conflict_types

    # Existing backend records remain untouched
    assert client.get("/api/v1/workouts/active", headers=headers).json()["active_workout"]["title"] == "Live Session"
    assert client.get("/api/v1/nutrition/targets", headers=headers).json()["daily_calories"] == "2000.00"


def test_rollback_on_failure_and_production_guard(
    client: TestClient,
    db_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    def _fail_commit(self: Session) -> None:
        raise OperationalError("COMMIT", {}, Exception("simulated disk full"))

    monkeypatch.setattr(Session, "commit", _fail_commit)
    resp = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=_sample_payload("mig-fail-001"),
        headers=headers,
    )
    assert resp.status_code == 503
    monkeypatch.undo()

    with TestingSession() as db:
        assert db.scalars(select(WorkoutSession)).all() == []
        assert db.scalars(select(Meal)).all() == []
        assert db.scalars(select(XPLedger)).all() == []
        assert db.scalars(select(LegacyMigrationRecord)).all() == []

    # Production guard rejects unauthenticated dev-user import
    prod_settings = Settings(
        APP_ENV="production",
        DATABASE_URL="postgresql+psycopg://u:p@localhost:5432/evolv",
        AUTH_JWT_SECRET="test-production-jwt-secret-32-chars-minimum",
        RATE_LIMIT_BACKEND="redis",
        REDIS_URL="redis://localhost:6379/0",
    )
    prod_app = create_app(prod_settings)
    prod_app.dependency_overrides[get_settings] = lambda: prod_settings
    with TestClient(prod_app) as prod_client:
        prod_resp = prod_client.post(
            "/api/v1/migrations/legacy-v1/import",
            json=_sample_payload("mig-prod-001"),
            headers=headers,
        )
        assert prod_resp.status_code == 401


def test_concurrent_duplicate_migration_commit_returns_idempotent_replay(
    client: TestClient,
    db_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)
    payload = _sample_payload("mig-concurrent-001")

    # First request commits normally
    first = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=payload,
        headers=headers,
    )
    assert first.status_code == 200

    # Simulate a racing second request that passed the initial SELECT before first committed
    from app.services import migration_service

    original_compute = migration_service._compute_payload_hash
    real_commit = Session.commit
    injected = False

    def _race_commit(self: Session) -> None:
        nonlocal injected
        if not injected:
            injected = True
            raise IntegrityError(
                "INSERT INTO legacy_migration_records",
                {},
                Exception("UNIQUE constraint failed"),
            )
        real_commit(self)

    # Bypass initial check once by returning None on the first scalar lookup for LegacyMigrationRecord
    real_scalar = Session.scalar
    skipped_first_lookup = False

    def _race_scalar(self: Session, statement, *args, **kwargs):
        nonlocal skipped_first_lookup
        if (
            not skipped_first_lookup
            and "legacy_migration_records" in str(statement)
        ):
            skipped_first_lookup = True
            return None
        return real_scalar(self, statement, *args, **kwargs)

    monkeypatch.setattr(Session, "scalar", _race_scalar)
    monkeypatch.setattr(Session, "commit", _race_commit)
    race_resp = client.post(
        "/api/v1/migrations/legacy-v1/import",
        json=payload,
        headers=headers,
    )
    monkeypatch.undo()
    assert original_compute is not None

    assert race_resp.status_code == 200
    assert race_resp.json()["idempotent_replay"] is True
    with TestingSession() as db:
        assert len(db.scalars(select(LegacyMigrationRecord)).all()) == 1
