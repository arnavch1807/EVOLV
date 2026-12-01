from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import create_app
from app.models.nutrition import Meal, MealEntry
from app.models.user import User
from app.models.workout import WorkoutSession
from app.models.xp import XPLedger
from app.seeds.exercises import seed_exercises
from app.services import xp_service
from app.services.xp_service import calculate_progression, required_xp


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


@pytest.mark.parametrize(
    ("level", "expected_xp"),
    [
        (1, 0),
        (2, 100),
        (3, 225),
        (4, 375),
        (5, 550),
        (6, 750),
        (7, 975),
        (8, 1225),
        (9, 1500),
        (10, 1800),
        (11, 2125),
        (15, 3675),
    ],
)
def test_required_xp_thresholds_and_unbounded_levels(level: int, expected_xp: int) -> None:
    assert required_xp(level) == expected_xp
    prog = calculate_progression(expected_xp)
    assert prog.current_level == level
    assert prog.current_level_xp == expected_xp
    assert prog.xp_into_current_level == 0
    assert prog.progress_percentage == 0.0


@pytest.mark.parametrize(
    ("total_xp", "expected_level", "expected_current_xp", "expected_next_xp"),
    [
        (0, 1, 0, 100),
        (99, 1, 0, 100),
        (100, 2, 100, 225),
        (101, 2, 100, 225),
        (224, 2, 100, 225),
        (225, 3, 225, 375),
        (749, 5, 550, 750),
        (750, 6, 750, 975),
        (974, 6, 750, 975),
        (975, 7, 975, 1225),
    ],
)
def test_progression_boundaries_below_at_and_above(
    total_xp: int,
    expected_level: int,
    expected_current_xp: int,
    expected_next_xp: int,
) -> None:
    prog = calculate_progression(total_xp)
    assert prog.current_level == expected_level
    assert prog.current_level_xp == expected_current_xp
    assert prog.next_level_xp == expected_next_xp
    assert prog.xp_into_current_level == total_xp - expected_current_xp
    assert prog.xp_remaining == expected_next_xp - total_xp
    assert 0.0 <= prog.progress_percentage < 100.0

    half = calculate_progression(50)
    assert half.progress_percentage == 50.0


def test_workout_xp_awards_only_on_valid_completion_and_never_duplicates(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    # Empty user summary starts at Level 1, 0 XP
    assert client.get("/api/v1/xp/summary", headers=headers).json() == {
        "total_xp": 0,
        "current_level": 1,
        "current_level_xp": 0,
        "next_level_xp": 100,
        "xp_into_current_level": 0,
        "xp_remaining": 100,
        "progress_percentage": 0.0,
    }

    # Start workout, add exercise, add/edit/delete set -> 0 XP earned so far
    w_id = client.post("/api/v1/workouts", json={"title": "Push"}, headers=headers).json()["id"]
    ex_id = client.post(
        f"/api/v1/workouts/{w_id}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers,
    ).json()["id"]
    s1 = client.post(
        f"/api/v1/workouts/{w_id}/exercises/{ex_id}/sets",
        json={"repetitions": 10, "weight": "80.00", "is_completed": False},
        headers=headers,
    ).json()["id"]

    # Failed completion (0 completed sets) -> 400 and 0 XP
    assert client.post(f"/api/v1/workouts/{w_id}/complete", headers=headers).status_code == 400
    assert client.get("/api/v1/xp/summary", headers=headers).json()["total_xp"] == 0

    # Mark set complete, complete workout -> awards 10 XP
    client.patch(
        f"/api/v1/workouts/{w_id}/exercises/{ex_id}/sets/{s1}",
        json={"is_completed": True},
        headers=headers,
    )
    completed = client.post(f"/api/v1/workouts/{w_id}/complete", headers=headers)
    assert completed.status_code == 200
    comp_json = completed.json()
    assert comp_json["xp_awarded"] is True
    assert comp_json["xp_amount"] == 10
    assert comp_json["xp_event_key"] == f"workout:{w_id}"

    # Repeated completion -> 409 and ledger still has 1 entry (10 XP)
    assert client.post(f"/api/v1/workouts/{w_id}/complete", headers=headers).status_code == 409
    assert client.get("/api/v1/xp/summary", headers=headers).json()["total_xp"] == 10

    # Cancelled workout earns 0 XP
    w2_id = client.post("/api/v1/workouts", json={"title": "Cancel Me"}, headers=headers).json()["id"]
    assert client.post(f"/api/v1/workouts/{w2_id}/cancel", headers=headers).status_code == 200
    assert client.get("/api/v1/xp/summary", headers=headers).json()["total_xp"] == 10


def test_meal_xp_rules_cap_and_recreation_idempotency(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    sample_entry = {
        "food_name": "Oats",
        "quantity": "60",
        "quantity_unit": "g",
        "calories": "220",
        "protein": "8",
        "carbohydrates": "40",
        "fats": "4",
    }

    # Empty meal earns 0 XP
    empty_meal = client.post(
        "/api/v1/nutrition/meals",
        json={"category": "Breakfast", "meal_date": "2026-12-01", "entries": []},
        headers=headers_a,
    )
    assert empty_meal.status_code == 201
    assert empty_meal.json()["xp_awarded"] is False
    assert empty_meal.json()["xp_amount"] == 0
    assert client.get("/api/v1/xp/summary", headers=headers_a).json()["total_xp"] == 0

    # First entry added to empty meal earns 2 XP
    first_entry = client.post(
        f"/api/v1/nutrition/meals/{empty_meal.json()['id']}/entries",
        json=sample_entry,
        headers=headers_a,
    )
    assert first_entry.status_code == 201
    assert first_entry.json()["xp_awarded"] is True
    assert first_entry.json()["xp_amount"] == 2
    assert first_entry.json()["xp_event_key"] == "meal:2026-12-01:Breakfast"

    # Second entry to same meal earns 0 XP; editing/deleting earns 0 XP
    second_entry = client.post(
        f"/api/v1/nutrition/meals/{empty_meal.json()['id']}/entries",
        json=sample_entry,
        headers=headers_a,
    )
    assert second_entry.status_code == 201
    assert second_entry.json()["xp_awarded"] is False
    assert second_entry.json()["xp_amount"] == 0

    client.patch(
        f"/api/v1/nutrition/meals/{empty_meal.json()['id']}/entries/{first_entry.json()['id']}",
        json={"calories": "230"},
        headers=headers_a,
    )
    assert client.get("/api/v1/xp/summary", headers=headers_a).json()["total_xp"] == 2

    # Delete Breakfast and recreate Breakfast on same date -> must NOT award again!
    client.delete(
        f"/api/v1/nutrition/meals/{empty_meal.json()['id']}",
        headers=headers_a,
    )
    recreated = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [sample_entry],
        },
        headers=headers_a,
    )
    assert recreated.status_code == 201
    assert recreated.json()["xp_awarded"] is False
    assert recreated.json()["xp_amount"] == 0
    assert client.get("/api/v1/xp/summary", headers=headers_a).json()["total_xp"] == 2

    # Remaining 3 categories on same day earn 2 XP each -> 8 XP daily cap
    for cat in ("Lunch", "Dinner", "Snacks"):
        resp = client.post(
            "/api/v1/nutrition/meals",
            json={
                "category": cat,
                "meal_date": "2026-12-01",
                "entries": [sample_entry],
            },
            headers=headers_a,
        )
        assert resp.status_code == 201
        assert resp.json()["xp_awarded"] is True
        assert resp.json()["xp_amount"] == 2

    assert client.get("/api/v1/xp/summary", headers=headers_a).json()["total_xp"] == 8

    # Different date earns independently; different user earns independently
    next_day = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-02",
            "entries": [sample_entry],
        },
        headers=headers_a,
    )
    assert next_day.json()["xp_awarded"] is True
    assert client.get("/api/v1/xp/summary", headers=headers_a).json()["total_xp"] == 10

    user_b_meal = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [sample_entry],
        },
        headers=headers_b,
    )
    assert user_b_meal.json()["xp_awarded"] is True
    assert client.get("/api/v1/xp/summary", headers=headers_b).json()["total_xp"] == 2


def test_ledger_failure_rolls_back_workout_and_meal_atomically(
    client: TestClient,
    db_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    # Set up active workout ready for completion
    w_id = client.post("/api/v1/workouts", json={"title": "Atomic"}, headers=headers).json()["id"]
    ex_id = client.post(
        f"/api/v1/workouts/{w_id}/exercises",
        json={"exercise_id": "chest-push-up"},
        headers=headers,
    ).json()["id"]
    client.post(
        f"/api/v1/workouts/{w_id}/exercises/{ex_id}/sets",
        json={"repetitions": 15, "weight": None, "is_completed": True},
        headers=headers,
    )

    def _boom(*_args, **_kwargs):
        raise OperationalError("INSERT INTO xp_ledger", {}, Exception("ledger boom"))

    monkeypatch.setattr(xp_service, "award_workout_xp_in_tx", _boom)
    import app.services.workout_service as ws_mod

    monkeypatch.setattr(ws_mod, "award_workout_xp_in_tx", _boom)

    resp = client.post(f"/api/v1/workouts/{w_id}/complete", headers=headers)
    assert resp.status_code == 503

    # Workout must still be active (rolled back!)
    with TestingSession() as db:
        workout = db.get(WorkoutSession, uuid.UUID(w_id))
        assert workout is not None
        assert workout.status == "active"
        assert workout.completed_at is None

    # Meal creation with entries must also roll back if ledger fails
    import app.services.nutrition_service as ns_mod

    monkeypatch.setattr(ns_mod, "award_meal_xp_in_tx", _boom)
    meal_resp = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Eggs",
                    "quantity": "2",
                    "quantity_unit": "piece",
                    "calories": "140",
                    "protein": "12",
                    "carbohydrates": "1",
                    "fats": "10",
                }
            ],
        },
        headers=headers,
    )
    assert meal_resp.status_code == 503
    with TestingSession() as db:
        assert db.scalars(select(Meal)).all() == []
        assert db.scalars(select(MealEntry)).all() == []


def test_ledger_pagination_isolation_and_activity_deletion_survival(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    # Earn 10 XP from workout + 2 XP from meal = 12 XP
    w_id = client.post("/api/v1/workouts", json={"title": "Legs"}, headers=headers_a).json()["id"]
    ex_id = client.post(
        f"/api/v1/workouts/{w_id}/exercises",
        json={"exercise_id": "legs-back-squat"},
        headers=headers_a,
    ).json()["id"]
    client.post(
        f"/api/v1/workouts/{w_id}/exercises/{ex_id}/sets",
        json={"repetitions": 5, "weight": "100", "is_completed": True},
        headers=headers_a,
    )
    client.post(f"/api/v1/workouts/{w_id}/complete", headers=headers_a)

    m_id = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Rice",
                    "quantity": "200",
                    "quantity_unit": "g",
                    "calories": "260",
                    "protein": "5",
                    "carbohydrates": "56",
                    "fats": "0.5",
                }
            ],
        },
        headers=headers_a,
    ).json()["id"]

    # Add User B ledger row to verify isolation
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Salad",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "150",
                    "protein": "4",
                    "carbohydrates": "12",
                    "fats": "8",
                }
            ],
        },
        headers=headers_b,
    )

    # Delete source workout and meal directly
    client.delete(f"/api/v1/nutrition/meals/{m_id}", headers=headers_a)
    with TestingSession() as db:
        workout = db.get(WorkoutSession, uuid.UUID(w_id))
        assert workout is not None
        db.delete(workout)
        db.commit()

    # Ledger and summary survive deletion intact
    summary = client.get("/api/v1/xp/summary", headers=headers_a).json()
    assert summary["total_xp"] == 12
    assert summary["current_level"] == 1
    assert summary["xp_remaining"] == 88

    page1 = client.get("/api/v1/xp/ledger?limit=1&offset=0", headers=headers_a).json()
    page2 = client.get("/api/v1/xp/ledger?limit=1&offset=1", headers=headers_a).json()
    assert page1["total"] == 2
    assert len(page1["items"]) == 1
    assert len(page2["items"]) == 1
    assert page1["items"][0]["id"] != page2["items"][0]["id"]

    # Deterministic tie-breaking when timestamps are identical
    same_ts = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    with TestingSession() as db:
        e1 = XPLedger(
            user_id=user_a_id,
            event_key="tie:1",
            event_type="workout_completed",
            source_type="workout",
            xp_amount=10,
            description="Tie 1",
            activity_at=same_ts,
            created_at=same_ts,
        )
        e2 = XPLedger(
            user_id=user_a_id,
            event_key="tie:2",
            event_type="workout_completed",
            source_type="workout",
            xp_amount=10,
            description="Tie 2",
            activity_at=same_ts,
            created_at=same_ts,
        )
        db.add_all([e1, e2])
        db.commit()

    run1 = client.get("/api/v1/xp/ledger", headers=headers_a).json()["items"]
    run2 = client.get("/api/v1/xp/ledger", headers=headers_a).json()["items"]
    assert [i["id"] for i in run1] == [i["id"] for i in run2]

    # No public mutation endpoint exists
    assert client.post("/api/v1/xp/summary", headers=headers_a).status_code == 405
    assert client.post("/api/v1/xp/ledger", headers=headers_a).status_code == 405
