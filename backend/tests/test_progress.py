from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import datetime, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import create_app
from app.models.user import User
from app.models.workout import Exercise, WorkoutExercise, WorkoutSession, WorkoutSet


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
        db.add_all(
            [
                Exercise(
                    id="chest-barbell-bench",
                    name="Barbell Bench Press",
                    muscle_group="Chest",
                    is_bodyweight=False,
                ),
                Exercise(
                    id="chest-push-up",
                    name="Push-Up",
                    muscle_group="Chest",
                    is_bodyweight=True,
                ),
            ]
        )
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


def test_workout_progress_empty_periods_and_filters(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    empty = client.get(
        "/api/v1/progress/workouts?start_date=2026-11-25&end_date=2026-11-27&interval=day",
        headers=headers,
    )
    assert empty.status_code == 200
    payload = empty.json()
    assert payload["completed_workouts"] == 0
    assert payload["total_volume_kg"] == "0.0"
    assert payload["avg_duration_seconds"] is None
    assert payload["active_days"] == 0
    assert len(payload["series"]) == 3
    assert [b["workouts_count"] for b in payload["series"]] == [0, 0, 0]


def test_workout_progress_volume_bodyweight_incomplete_sets_and_tz_boundaries(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)

    with TestingSession() as db:
        # 2026-11-30 20:00 UTC is 2026-12-01 01:30 in Asia/Kolkata (+05:30)!
        w1 = WorkoutSession(
            user_id=user_a_id,
            title="Late UTC / Dec 1 IST",
            status="completed",
            started_at=datetime(2026, 11, 30, 19, 15, tzinfo=timezone.utc),
            completed_at=datetime(2026, 11, 30, 20, 0, tzinfo=timezone.utc),
            duration_seconds=2700,
        )
        # Second completed workout on 2026-12-01 UTC
        w2 = WorkoutSession(
            user_id=user_a_id,
            title="Dec 1 Evening",
            status="completed",
            started_at=datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc),
            completed_at=datetime(2026, 12, 1, 10, 30, tzinfo=timezone.utc),
            duration_seconds=1800,
        )
        # Cancelled and active workouts (must be excluded)
        w_cancel = WorkoutSession(
            user_id=user_a_id,
            title="Cancelled",
            status="cancelled",
            started_at=datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc),
        )
        w_active = WorkoutSession(
            user_id=user_a_id,
            title="Active",
            status="active",
            started_at=datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc),
        )
        # User B completed workout (must be excluded)
        w_b = WorkoutSession(
            user_id=user_b_id,
            title="User B",
            status="completed",
            started_at=datetime(2026, 12, 1, 11, 0, tzinfo=timezone.utc),
            completed_at=datetime(2026, 12, 1, 11, 45, tzinfo=timezone.utc),
            duration_seconds=2700,
        )
        db.add_all([w1, w2, w_cancel, w_active, w_b])
        db.flush()

        # w1 has 2 exercises: weighted bench + bodyweight pushup + incomplete set
        ex1 = WorkoutExercise(
            workout_session_id=w1.id,
            exercise_id="chest-barbell-bench",
            exercise_name_snapshot="Barbell Bench Press",
            muscle_group_snapshot="Chest",
            is_bodyweight_snapshot=False,
            position=0,
        )
        ex2 = WorkoutExercise(
            workout_session_id=w1.id,
            exercise_id="chest-push-up",
            exercise_name_snapshot="Push-Up",
            muscle_group_snapshot="Chest",
            is_bodyweight_snapshot=True,
            position=1,
        )
        ex_w2 = WorkoutExercise(
            workout_session_id=w2.id,
            exercise_id="chest-barbell-bench",
            exercise_name_snapshot="Barbell Bench Press",
            muscle_group_snapshot="Chest",
            is_bodyweight_snapshot=False,
            position=0,
        )
        ex_wb = WorkoutExercise(
            workout_session_id=w_b.id,
            exercise_id="chest-barbell-bench",
            exercise_name_snapshot="Barbell Bench Press",
            muscle_group_snapshot="Chest",
            is_bodyweight_snapshot=False,
            position=0,
        )
        db.add_all([ex1, ex2, ex_w2, ex_wb])
        db.flush()

        db.add_all(
            [
                # w1 bench: 10 x 80 = 800 (completed), 8 x 90 = excluded (incomplete)
                WorkoutSet(
                    workout_exercise_id=ex1.id,
                    set_number=1,
                    repetitions=10,
                    weight=Decimal("80.00"),
                    is_completed=True,
                ),
                WorkoutSet(
                    workout_exercise_id=ex1.id,
                    set_number=2,
                    repetitions=8,
                    weight=Decimal("90.00"),
                    is_completed=False,
                ),
                # w1 pushup: completed set with null weight -> counts as completed set, 0 volume
                WorkoutSet(
                    workout_exercise_id=ex2.id,
                    set_number=1,
                    repetitions=20,
                    weight=None,
                    is_completed=True,
                ),
                # w2 bench: 5 x 100 = 500
                WorkoutSet(
                    workout_exercise_id=ex_w2.id,
                    set_number=1,
                    repetitions=5,
                    weight=Decimal("100.00"),
                    is_completed=True,
                ),
                # w_b bench: must not count
                WorkoutSet(
                    workout_exercise_id=ex_wb.id,
                    set_number=1,
                    repetitions=10,
                    weight=Decimal("200.00"),
                    is_completed=True,
                ),
            ]
        )
        db.commit()

    # In UTC: w1 is on 2026-11-30, w2 is on 2026-12-01
    utc_resp = client.get(
        "/api/v1/progress/workouts?start_date=2026-11-30&end_date=2026-12-01&interval=day&tz=UTC",
        headers=headers_a,
    ).json()
    assert utc_resp["completed_workouts"] == 2
    assert utc_resp["completed_sets"] == 3
    assert utc_resp["total_volume_kg"] == "1300.0"
    assert utc_resp["total_duration_seconds"] == 4500
    assert utc_resp["avg_duration_seconds"] == 2250
    assert utc_resp["active_days"] == 2
    assert [b["workouts_count"] for b in utc_resp["series"]] == [1, 1]

    # In Asia/Kolkata: BOTH w1 and w2 fall on 2026-12-01!
    ist_resp = client.get(
        "/api/v1/progress/workouts?start_date=2026-12-01&end_date=2026-12-01&interval=day&tz=Asia/Kolkata",
        headers=headers_a,
    ).json()
    assert ist_resp["completed_workouts"] == 2
    assert ist_resp["active_days"] == 1
    assert ist_resp["series"][0]["total_volume_kg"] == "1300.0"

    # Weekly bucket aggregation
    weekly = client.get(
        "/api/v1/progress/workouts?start_date=2026-11-30&end_date=2026-12-06&interval=week&tz=UTC",
        headers=headers_a,
    ).json()
    assert len(weekly["series"]) == 1
    assert weekly["series"][0]["workouts_count"] == 2
    assert weekly["series"][0]["total_volume_kg"] == "1300.0"

    # Per-exercise strength progression
    strength = client.get(
        "/api/v1/progress/strength?start_date=2026-11-30&end_date=2026-12-01&exercise_id=chest-barbell-bench&tz=UTC",
        headers=headers_a,
    ).json()
    assert strength["selected_exercise_id"] == "chest-barbell-bench"
    assert len(strength["exercises"]) == 2
    assert strength["peak_weight_kg"] == "100.0"
    assert strength["peak_reps"] == 10
    assert len(strength["points"]) == 2
    assert strength["points"][0]["session_volume_kg"] == "800.0"
    assert strength["points"][1]["session_volume_kg"] == "500.0"


def test_nutrition_progress_and_overview_with_targets_and_isolation(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    client.put(
        "/api/v1/nutrition/targets",
        json={"daily_calories": "2200.00", "protein_target": "150.00"},
        headers=headers_a,
    )

    # Day 1: 2 meals (within cal 2000 <= 2200, meets protein 160 >= 150)
    m1 = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Eggs",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "1000.15",
                    "protein": "80.15",
                    "carbohydrates": "50.00",
                    "fats": "30.00",
                }
            ],
        },
        headers=headers_a,
    ).json()
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Dinner",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Steak",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "1000.15",
                    "protein": "80.15",
                    "carbohydrates": "40.00",
                    "fats": "35.00",
                }
            ],
        },
        headers=headers_a,
    )

    # Day 2: empty (zero-filled)
    # Day 3: exceeds calories (2500 > 2200), misses protein (100 < 150)
    m3 = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": "2026-12-03",
            "entries": [
                {
                    "food_name": "Pasta",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "2500.00",
                    "protein": "100.00",
                    "carbohydrates": "300.00",
                    "fats": "80.00",
                },
                {
                    "food_name": "Deleted Extra",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "500.00",
                    "protein": "20.00",
                    "carbohydrates": "50.00",
                    "fats": "10.00",
                },
            ],
        },
        headers=headers_a,
    ).json()
    # Delete extra entry -> must not be counted
    client.delete(
        f"/api/v1/nutrition/meals/{m3['id']}/entries/{m3['entries'][1]['id']}",
        headers=headers_a,
    )

    # User B entry on 2026-12-01 (must not leak)
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "User B Food",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "9999.00",
                    "protein": "99.00",
                    "carbohydrates": "99.00",
                    "fats": "99.00",
                }
            ],
        },
        headers=headers_b,
    )

    np = client.get(
        "/api/v1/progress/nutrition?start_date=2026-12-01&end_date=2026-12-03&interval=day",
        headers=headers_a,
    ).json()
    assert np["logged_days"] == 2
    assert np["days_within_calorie_target"] == 1
    assert np["days_meeting_protein_target"] == 1
    assert np["series"][0]["calories"] == "2000.3"
    assert np["series"][0]["protein"] == "160.3"
    assert np["series"][0]["within_calorie_target"] is True
    assert np["series"][1]["calories"] == "0.0"  # empty day zero-filled
    assert np["series"][2]["calories"] == "2500.0"
    assert np["series"][2]["within_calorie_target"] is False

    # Overview endpoint reuses XP, workout, and nutrition
    ov = client.get(
        "/api/v1/progress/overview?start_date=2026-12-01&end_date=2026-12-03",
        headers=headers_a,
    ).json()
    assert ov["xp"]["total_xp"] == 6  # 3 meals with entries (Breakfast, Dinner, Lunch)
    assert ov["nutrition_logged_days"] == 2
    assert ov["workouts_completed"] == 0
    assert m1["id"] != m3["id"]


@pytest.mark.parametrize(
    "query",
    [
        "start_date=2026-12-10&end_date=2026-12-01",
        "start_date=bad-date",
        "interval=month",
        "tz=Invalid/Zone",
    ],
)
def test_progress_invalid_query_params(
    client: TestClient,
    db_factory,
    query: str,
) -> None:
    _, user_a_id, _ = db_factory
    resp = client.get(f"/api/v1/progress/workouts?{query}", headers=_headers(user_a_id))
    assert resp.status_code in (400, 422)


def test_progress_database_error_returns_safe_503(db_factory) -> None:
    _, user_a_id, _ = db_factory
    app = create_app()

    class _FailingSession:
        def get(self, model, key):
            if model is User and key == user_a_id:
                return User(id=user_a_id, display_name="Arnav")
            return None

        def execute(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@db/evolv"))

        def rollback(self) -> None:
            pass

    def _override_db():
        yield _FailingSession()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as failing_client:
        resp = failing_client.get(
            "/api/v1/progress/workouts?start_date=2026-12-01&end_date=2026-12-07",
            headers=_headers(user_a_id),
        )
    assert resp.status_code == 503
    assert resp.json() == {"detail": "Database is currently unavailable."}
    assert "secret" not in resp.text
