from __future__ import annotations

import os
import uuid
from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings, get_settings
from app.database import Base, create_db_engine, get_db
from app.main import create_app
from app.models.auth import UserSession
from app.models.nutrition import Meal, MealEntry, NutritionTarget
from app.models.user import User
from app.models.workout import Exercise, WorkoutExercise, WorkoutSession, WorkoutSet
from app.models.xp import XPLedger
from app.schemas.migration import (
    LegacyMigrationImportRequest,
    LegacyWorkoutInput,
    LegacyXPEventInput,
)
from app.seeds.exercises import seed_exercises
from app.services import migration_service, nutrition_service, workout_service
from app.services.auth import (
    EmailAlreadyExistsError,
    RefreshReplayDetectedError,
    create_session,
    register_user,
    rotate_refresh_session,
)
from app.services.migration_service import MigrationConflictError
from app.services.workout_service import WorkoutConflictError

BACKEND_DIR = Path(__file__).resolve().parents[1]
ALEMBIC_INI = BACKEND_DIR / "alembic.ini"

PG_TEST_URL = os.environ.get("EVOLV_PG_TEST_URL", "").strip()
IN_CI = os.environ.get("CI", "").lower() in {"1", "true", "yes"}

pytestmark = pytest.mark.postgres


def _get_pg_url() -> str:
    if not PG_TEST_URL:
        if IN_CI:
            pytest.fail("EVOLV_PG_TEST_URL must be configured when running in CI.")
        pytest.skip("EVOLV_PG_TEST_URL is not set; skipping PostgreSQL integration tests.")
    if not PG_TEST_URL.startswith(("postgresql+psycopg://", "postgresql://")):
        pytest.fail("EVOLV_PG_TEST_URL must be a valid PostgreSQL connection URL.")
    return PG_TEST_URL


def _make_alembic_config(pg_url: str) -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.set_main_option("sqlalchemy.url", pg_url.replace("%", "%%"))
    return cfg


@pytest.fixture(scope="module")
def pg_engine() -> Generator[Engine, None, None]:
    pg_url = _get_pg_url()
    engine = create_db_engine(pg_url)
    # Ensure schema starts from a clean migrated state for this module.
    cfg = _make_alembic_config(pg_url)
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        current_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
        assert current_rev == "0004_auth_users_and_sessions"
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture()
def pg_db_factory(
    pg_engine: Engine,
) -> Generator[tuple[sessionmaker[Session], uuid.UUID, uuid.UUID], None, None]:
    """Provide an isolated PostgreSQL session factory with fresh seeded users per test."""
    TestingSession = sessionmaker(bind=pg_engine, autoflush=False, autocommit=False)
    with TestingSession() as db:
        db.execute(
            text(
                "TRUNCATE TABLE "
                "xp_ledger, legacy_migration_records, nutrition_targets, "
                "meal_entries, meals, workout_sets, workout_exercises, "
                "workout_sessions, user_sessions, exercises, users RESTART IDENTITY CASCADE"
            )
        )
        seed_exercises(db)
        user_a = User(display_name="Arnav", email="arnav.pg@evolv.test")
        user_b = User(display_name="Riya", email="riya.pg@evolv.test")
        db.add_all([user_a, user_b])
        db.commit()
        user_a_id = user_a.id
        user_b_id = user_b.id

    yield TestingSession, user_a_id, user_b_id


@pytest.fixture()
def pg_client(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> Generator[TestClient, None, None]:
    TestingSession, _user_a_id, _user_b_id = pg_db_factory
    app = create_app(Settings(DATABASE_URL=_get_pg_url(), APP_ENV="test"))

    def _override_get_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def test_postgres_migrations_constraints_and_downgrade_roundtrip(pg_engine: Engine) -> None:
    cfg = _make_alembic_config(_get_pg_url())

    try:
        # Downgrade 0004 -> 0003 and verify auth schema removal.
        command.downgrade(cfg, "0003_unique_active_workout")
        insp_0003 = inspect(pg_engine)
        assert "user_sessions" not in set(insp_0003.get_table_names())
        user_cols_0003 = {col["name"] for col in insp_0003.get_columns("users")}
        assert "password_hash" not in user_cols_0003

        # Downgrade 0003 -> 0002 and verify partial active-workout index removal.
        command.downgrade(cfg, "0002_legacy_migration_records")
        insp_0002 = inspect(pg_engine)
        mid_indexes = {idx["name"] for idx in insp_0002.get_indexes("workout_sessions")}
        assert "uq_workout_sessions_one_active_per_user" not in mid_indexes
    finally:
        command.upgrade(cfg, "head")

    with pg_engine.connect() as conn:
        head_rev = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
        assert head_rev == "0004_auth_users_and_sessions"

    insp = inspect(pg_engine)
    expected_tables = set(Base.metadata.tables.keys())
    actual_tables = set(insp.get_table_names()) - {"alembic_version"}
    assert expected_tables == actual_tables

    user_cols = {col["name"] for col in insp.get_columns("users")}
    assert {
        "password_hash",
        "auth_provider",
        "is_active",
        "is_email_verified",
        "token_version",
        "last_login_at",
    }.issubset(user_cols)

    user_indexes = {idx["name"] for idx in insp.get_indexes("users")}
    assert "uq_users_email_lower" in user_indexes

    session_uqs = {uq["name"] for uq in insp.get_unique_constraints("user_sessions")}
    assert "uq_user_sessions_token_hash" in session_uqs

    workout_indexes = {idx["name"] for idx in insp.get_indexes("workout_sessions")}
    assert "uq_workout_sessions_one_active_per_user" in workout_indexes

    xp_uqs = {uq["name"] for uq in insp.get_unique_constraints("xp_ledger")}
    assert "uq_xp_ledger_user_event_key" in xp_uqs

    meal_uqs = {uq["name"] for uq in insp.get_unique_constraints("meals")}
    assert "uq_meals_user_date_category" in meal_uqs

    mig_uqs = {uq["name"] for uq in insp.get_unique_constraints("legacy_migration_records")}
    assert "uq_legacy_migrations_user_migration_id" in mig_uqs


def test_postgres_config_pool_and_production_dev_header_blocked(pg_engine: Engine) -> None:
    assert pg_engine.pool._pre_ping is True
    prod_settings = Settings(
        DATABASE_URL=_get_pg_url(),
        APP_ENV="production",
        AUTH_JWT_SECRET="ci-test-production-jwt-secret-32-chars-min",
        RATE_LIMIT_BACKEND="redis",
        REDIS_URL="redis://localhost:6379/0",
    )
    prod_app = create_app(prod_settings)
    prod_app.dependency_overrides[get_settings] = lambda: prod_settings
    with TestClient(prod_app) as prod_client:
        res = prod_client.get(
            "/api/v1/workouts/active",
            headers={"X-Dev-User-Id": str(uuid.uuid4())},
        )
        assert res.status_code == 401


def test_postgres_numeric_precision_timestamps_and_on_delete_set_null(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
    pg_client: TestClient,
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory
    headers = {"X-Dev-User-Id": str(user_a_id)}

    # Workout Numeric(7, 2) precision & ON DELETE SET NULL on catalogue exercise
    start_res = pg_client.post("/api/v1/workouts", json={"title": "Precision Test"}, headers=headers)
    assert start_res.status_code == 201
    workout_id = start_res.json()["id"]

    ex_res = pg_client.post(
        f"/api/v1/workouts/{workout_id}/exercises",
        json={"exercise_id": "chest-barbell-bench"},
        headers=headers,
    )
    assert ex_res.status_code == 201
    we_id = ex_res.json()["id"]
    assert ex_res.json()["sets"] == []

    set_res = pg_client.post(
        f"/api/v1/workouts/{workout_id}/exercises/{we_id}/sets",
        json={"repetitions": 5, "weight": 80.0, "is_completed": False},
        headers=headers,
    )
    assert set_res.status_code == 201
    set_id = set_res.json()["id"]

    upd_res = pg_client.patch(
        f"/api/v1/workouts/{workout_id}/exercises/{we_id}/sets/{set_id}",
        json={"repetitions": 5, "weight": 82.55, "is_completed": True},
        headers=headers,
    )
    assert upd_res.status_code == 200
    assert Decimal(str(upd_res.json()["weight"])) == Decimal("82.55")

    comp_res = pg_client.post(f"/api/v1/workouts/{workout_id}/complete", headers=headers)
    assert comp_res.status_code == 200
    assert comp_res.json()["xp_awarded"] is True
    assert comp_res.json()["xp_amount"] == 10

    with TestingSession() as db:
        db.delete(db.get(Exercise, "chest-barbell-bench"))
        db.commit()
        we = db.scalar(select(WorkoutExercise).where(WorkoutExercise.id == uuid.UUID(we_id)))
        assert we is not None
        assert we.exercise_id is None
        assert we.exercise_name_snapshot == "Barbell Bench Press"

    # Nutrition date-only meal_date + Decimal precision
    meal_res = pg_client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Oats",
                    "quantity": 80.5,
                    "quantity_unit": "g",
                    "calories": 304.25,
                    "protein": 10.45,
                    "carbohydrates": 54.15,
                    "fats": 5.25,
                }
            ],
        },
        headers=headers,
    )
    assert meal_res.status_code == 201
    body = meal_res.json()
    assert body["meal_date"] == "2026-12-01"
    assert body["xp_awarded"] is True
    assert body["xp_amount"] == 2
    assert Decimal(str(body["entries"][0]["calories"])) == Decimal("304.25")


def test_postgres_transaction_rollback_on_xp_failure(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory

    with TestingSession() as db:
        workout = workout_service.start_workout(db, user_a_id, title="Rollback Session")
        we = workout_service.add_exercise_to_workout(
            db, user_a_id, workout.id, exercise_id="chest-push-up"
        )
        workout_service.add_set_to_exercise(
            db,
            user_a_id,
            workout.id,
            we.id,
            repetitions=10,
            weight=None,
            is_completed=True,
        )
        workout_id = workout.id

    def _boom(*_args, **_kwargs):
        raise RuntimeError("Simulated XP failure")

    monkeypatch.setattr(workout_service, "award_workout_xp_in_tx", _boom)

    with TestingSession() as db:
        with pytest.raises(RuntimeError, match="Simulated XP failure"):
            workout_service.complete_workout(db, user_a_id, workout_id)
        db.rollback()

    with TestingSession() as db:
        refreshed = db.get(WorkoutSession, workout_id)
        assert refreshed is not None
        assert refreshed.status == "active"
        assert refreshed.completed_at is None
        xp_rows = list(db.scalars(select(XPLedger).where(XPLedger.user_id == user_a_id)).all())
        assert xp_rows == []


def test_postgres_concurrent_active_workout_and_completion_xp(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory

    def _try_start() -> str:
        with TestingSession() as db:
            try:
                workout_service.start_workout(db, user_a_id, title="Concurrent Start")
                return "created"
            except WorkoutConflictError:
                return "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: _try_start(), range(2)))

    assert sorted(results) == ["conflict", "created"]

    with TestingSession() as db:
        active = workout_service.get_active_workout(db, user_a_id)
        assert active is not None
        workout_id = active.id
        we = workout_service.add_exercise_to_workout(
            db, user_a_id, workout_id, exercise_id="chest-push-up"
        )
        workout_service.add_set_to_exercise(
            db,
            user_a_id,
            workout_id,
            we.id,
            repetitions=12,
            weight=None,
            is_completed=True,
        )

    def _try_complete() -> tuple[str, bool]:
        with TestingSession() as db:
            try:
                _w, xp = workout_service.complete_workout(db, user_a_id, workout_id)
                return ("ok", xp.xp_awarded)
            except WorkoutConflictError:
                return ("conflict", False)

    with ThreadPoolExecutor(max_workers=2) as pool:
        comp_results = list(pool.map(lambda _: _try_complete(), range(2)))

    awarded_count = sum(1 for status, awarded in comp_results if status == "ok" and awarded)
    assert awarded_count == 1

    with TestingSession() as db:
        xp_rows = list(db.scalars(select(XPLedger).where(XPLedger.user_id == user_a_id)).all())
        assert len(xp_rows) == 1
        assert xp_rows[0].xp_amount == 10


def test_postgres_concurrent_meal_xp_and_target_upsert(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory

    with TestingSession() as db:
        meal = nutrition_service.create_meal(
            db,
            user_a_id,
            category="Lunch",
            meal_date=date(2026, 12, 1),
            notes=None,
            entries=[],
        )[0]
        meal_id = meal.id

    def _add_entry(food: str) -> bool:
        with TestingSession() as db:
            _entry, xp = nutrition_service.add_meal_entry(
                db,
                user_a_id,
                meal_id,
                food_name=food,
                quantity=Decimal("100"),
                quantity_unit="g",
                calories=Decimal("200"),
                protein=Decimal("20"),
                carbohydrates=Decimal("10"),
                fats=Decimal("5"),
                notes=None,
            )
            return xp.xp_awarded

    with ThreadPoolExecutor(max_workers=2) as pool:
        meal_xp_results = list(pool.map(_add_entry, ["Chicken", "Rice"]))

    assert meal_xp_results.count(True) == 1
    with TestingSession() as db:
        xp_rows = list(db.scalars(select(XPLedger).where(XPLedger.user_id == user_a_id)).all())
        assert len(xp_rows) == 1
        assert xp_rows[0].event_key == "meal:2026-12-01:Lunch"

    def _upsert_target(kcal: int) -> Decimal | None:
        with TestingSession() as db:
            t = nutrition_service.upsert_nutrition_targets(
                db,
                user_a_id,
                daily_calories=Decimal(str(kcal)),
                protein_target=Decimal("160"),
                carbohydrates_target=Decimal("250"),
                fats_target=Decimal("70"),
            )
            return t.daily_calories

    with ThreadPoolExecutor(max_workers=2) as pool:
        upsert_res = list(pool.map(_upsert_target, [2400, 2500]))

    assert len(upsert_res) == 2
    with TestingSession() as db:
        targets = list(
            db.scalars(select(NutritionTarget).where(NutritionTarget.user_id == user_a_id)).all()
        )
        assert len(targets) == 1


def test_postgres_concurrent_legacy_migration_idempotency_and_conflict(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory

    payload = LegacyMigrationImportRequest(
        migration_id="pg-mig-001",
        workout_history=[
            LegacyWorkoutInput(
                legacy_id="legacy-pg-w1",
                title="PG Leg Day",
                status="completed",
                started_at=datetime(2026, 11, 25, 10, 0, tzinfo=timezone.utc),
                completed_at=datetime(2026, 11, 25, 10, 45, tzinfo=timezone.utc),
                duration_seconds=2700,
                exercises=[],
            )
        ],
        meals=[],
        xp_events=[
            LegacyXPEventInput(
                legacy_id="workout:legacy-pg-w1",
                event_type="workout_completed",
                xp_amount=10,
                source_key="legacy-pg-w1",
                description="Completed workout: PG Leg Day",
                activity_at=datetime(2026, 11, 25, 10, 45, tzinfo=timezone.utc),
                awarded_at=datetime(2026, 11, 25, 10, 45, 5, tzinfo=timezone.utc),
            )
        ],
    )

    def _run_identical() -> bool:
        with TestingSession() as db:
            res = migration_service.import_legacy_v1_data(db, user_a_id, payload)
            return res.idempotent_replay

    with ThreadPoolExecutor(max_workers=2) as pool:
        replay_flags = list(pool.map(lambda _: _run_identical(), range(2)))

    assert sorted(replay_flags) == [False, True]

    different_payload = payload.model_copy(
        update={
            "workout_history": [
                LegacyWorkoutInput(
                    legacy_id="legacy-pg-w1",
                    title="PG Different Day",
                    status="completed",
                    started_at=datetime(2026, 11, 25, 10, 0, tzinfo=timezone.utc),
                    completed_at=datetime(2026, 11, 25, 10, 45, tzinfo=timezone.utc),
                    duration_seconds=2700,
                    exercises=[],
                )
            ]
        }
    )

    with TestingSession() as db:
        with pytest.raises(MigrationConflictError):
            migration_service.import_legacy_v1_data(db, user_a_id, different_payload)


def test_postgres_dashboard_and_progress_timezone_boundaries(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
    pg_client: TestClient,
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory
    headers = {"X-Dev-User-Id": str(user_a_id)}

    with TestingSession() as db:
        # 2026-11-30T20:00:00Z is 2026-12-01 01:30:00 in Asia/Kolkata (+05:30)
        ws = WorkoutSession(
            user_id=user_a_id,
            title="Late Night UTC Session",
            status="completed",
            started_at=datetime(2026, 11, 30, 19, 30, tzinfo=timezone.utc),
            completed_at=datetime(2026, 11, 30, 20, 0, tzinfo=timezone.utc),
            duration_seconds=1800,
        )
        db.add(ws)
        db.flush()
        we = WorkoutExercise(
            workout_session_id=ws.id,
            exercise_id="chest-barbell-bench",
            exercise_name_snapshot="Barbell Bench Press",
            muscle_group_snapshot="Chest",
            is_bodyweight_snapshot=False,
            position=1,
        )
        db.add(we)
        db.flush()
        db.add(
            WorkoutSet(
                workout_exercise_id=we.id,
                set_number=1,
                repetitions=10,
                weight=Decimal("100.00"),
                is_completed=True,
            )
        )
        db.commit()

    dash_kolkata = pg_client.get(
        "/api/v1/dashboard/summary?date=2026-12-01&tz=Asia/Kolkata",
        headers=headers,
    )
    assert dash_kolkata.status_code == 200
    assert dash_kolkata.json()["workout_overview"]["workouts_completed_today"] == 1

    prog_kolkata = pg_client.get(
        "/api/v1/progress/workouts?start_date=2026-12-01&end_date=2026-12-01&interval=day&tz=Asia/Kolkata",
        headers=headers,
    )
    assert prog_kolkata.status_code == 200
    assert Decimal(str(prog_kolkata.json()["total_volume_kg"])) == Decimal("1000.00")


def test_postgres_migration_0004_preserves_users_data_and_email_rules(
    pg_engine: Engine,
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory
    cfg = _make_alembic_config(_get_pg_url())

    # Downgrade to 0003, insert legacy workout + mixed-case email, then upgrade to 0004
    command.downgrade(cfg, "0003_unique_active_workout")
    try:
        with TestingSession() as db:
            db.execute(
                text("UPDATE users SET email = :email WHERE id = :uid"),
                {"email": "  Arnav.Preserved@EVOLV.Fit ", "uid": user_a_id},
            )
            db.execute(
                text(
                    "INSERT INTO workout_sessions (id, user_id, title, status, started_at, completed_at, duration_seconds) "
                    "VALUES (:wid, :uid, 'Pre-0004 Session', 'completed', now(), now(), 600)"
                ),
                {"wid": uuid.uuid4(), "uid": user_a_id},
            )
            db.commit()

        command.upgrade(cfg, "head")

        with TestingSession() as db:
            preserved = db.get(User, user_a_id)
            assert preserved is not None
            assert preserved.email == "arnav.preserved@evolv.fit"
            assert preserved.password_hash is None
            assert preserved.is_active is True
            assert preserved.token_version == 1
            ws_count = db.scalar(
                select(WorkoutSession).where(WorkoutSession.user_id == user_a_id)
            )
            assert ws_count is not None

            # Case-insensitive email uniqueness enforced by uq_users_email_lower
            db.add(User(display_name="Dup", email="ARNAV.PRESERVED@evolv.fit"))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()

        # Verify whitespace collision and blank email detection abort 0004 cleanly
        command.downgrade(cfg, "0003_unique_active_workout")
        with TestingSession() as db:
            dup_id = uuid.uuid4()
            db.execute(
                text("INSERT INTO users (id, display_name, email) VALUES (:id, 'Dup2', :email)"),
                {"id": dup_id, "email": " arnav.preserved@evolv.fit "},
            )
            db.commit()

        with pytest.raises(RuntimeError, match="duplicate normalized email"):
            command.upgrade(cfg, "head")

        with TestingSession() as db:
            db.execute(text("DELETE FROM users WHERE id = :id"), {"id": dup_id})
            blank_id = uuid.uuid4()
            db.execute(
                text("INSERT INTO users (id, display_name, email) VALUES (:id, 'Blank', '   ')"),
                {"id": blank_id},
            )
            db.commit()

        with pytest.raises(RuntimeError, match="empty or whitespace-only"):
            command.upgrade(cfg, "head")

        with TestingSession() as db:
            db.execute(text("DELETE FROM users WHERE id = :id"), {"id": blank_id})
            null_id = uuid.uuid4()
            db.execute(
                text("INSERT INTO users (id, display_name, email) VALUES (:id, 'LegacyNull', NULL)"),
                {"id": null_id},
            )
            db.commit()
    finally:
        command.upgrade(cfg, "head")

    with TestingSession() as db:
        null_user = db.get(User, null_id)
        assert null_user is not None
        assert null_user.email is None
        assert null_user.password_hash is None


def test_postgres_concurrent_refresh_rotation_and_replay_revocation(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, user_a_id, _ = pg_db_factory
    cfg = Settings(
        _env_file=None,
        DATABASE_URL=_get_pg_url(),
        APP_ENV="test",
        AUTH_JWT_SECRET="pg-test-jwt-secret-at-least-32-chars",
    )

    with TestingSession() as db:
        sess, raw_token = create_session(db, user_id=user_a_id, settings=cfg)
        family_id = sess.token_family_id

    def _try_rotate() -> str:
        with TestingSession() as db:
            try:
                rotate_refresh_session(db, raw_refresh_token=raw_token, settings=cfg)
                return "rotated"
            except RefreshReplayDetectedError:
                return "replay_detected"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda _: _try_rotate(), range(2)))

    assert sorted(outcomes) == ["replay_detected", "rotated"]

    with TestingSession() as db:
        family_rows = list(
            db.scalars(
                select(UserSession).where(UserSession.token_family_id == family_id)
            ).all()
        )
        assert len(family_rows) == 2
        assert all(row.revoked_at is not None for row in family_rows)


def test_postgres_concurrent_duplicate_registration(
    pg_db_factory: tuple[sessionmaker[Session], uuid.UUID, uuid.UUID],
) -> None:
    TestingSession, _user_a_id, _ = pg_db_factory
    cfg = Settings(
        _env_file=None,
        DATABASE_URL=_get_pg_url(),
        APP_ENV="test",
        AUTH_JWT_SECRET="pg-test-jwt-secret-at-least-32-chars",
    )

    def _try_register(email: str) -> str:
        with TestingSession() as db:
            try:
                register_user(
                    db,
                    display_name="Race Athlete",
                    email=email,
                    password="StrongPassword!123",
                    settings=cfg,
                )
                return "created"
            except EmailAlreadyExistsError:
                return "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(_try_register, ["Race@EVOLV.Fit", "race@evolv.fit"]))

    assert sorted(outcomes) == ["conflict", "created"]
    with TestingSession() as db:
        matches = list(
            db.scalars(select(User).where(User.email == "race@evolv.fit")).all()
        )
        assert len(matches) == 1


def test_postgres_two_user_isolation_and_sessions(
    pg_client: TestClient,
) -> None:
    reg_a = pg_client.post(
        "/api/v1/auth/register",
        json={"display_name": "PG User A", "email": "pga@evolv.test", "password": "PasswordA!123"},
    ).json()
    pg_client.cookies.clear()
    reg_b = pg_client.post(
        "/api/v1/auth/register",
        json={"display_name": "PG User B", "email": "pgb@evolv.test", "password": "PasswordB!123"},
    ).json()

    headers_a = {"Authorization": f"Bearer {reg_a['access_token']}"}
    headers_b = {"Authorization": f"Bearer {reg_b['access_token']}"}

    w_a = pg_client.post("/api/v1/workouts", json={"title": "PG A Session"}, headers=headers_a).json()
    assert pg_client.get(f"/api/v1/workouts/{w_a['id']}", headers=headers_b).status_code == 404

    sessions_a = pg_client.get("/api/v1/auth/sessions", headers=headers_a).json()["items"]
    assert len(sessions_a) == 1
    assert pg_client.delete(f"/api/v1/auth/sessions/{sessions_a[0]['id']}", headers=headers_b).status_code == 404

    # Revoking User B's sessions leaves User A's session valid
    assert (
        pg_client.post(
            "/api/v1/auth/sessions/revoke-all",
            json={"keep_current": False},
            headers=headers_b,
        ).status_code
        == 204
    )
    assert pg_client.get("/api/v1/auth/me", headers=headers_b).status_code == 401
    assert pg_client.get("/api/v1/auth/me", headers=headers_a).status_code == 200


def test_redis_atomic_sliding_window_concurrency() -> None:
    redis_url = os.environ.get("EVOLV_REDIS_TEST_URL", "").strip()
    if not redis_url:
        if IN_CI:
            pytest.fail("EVOLV_REDIS_TEST_URL must be configured when running in CI.")
        pytest.skip("EVOLV_REDIS_TEST_URL is not set; skipping live Redis test.")

    from fastapi import HTTPException
    from app.services.auth.rate_limiter import RedisSlidingWindowRateLimiter

    limiter = RedisSlidingWindowRateLimiter(redis_url, fail_closed=True)
    limiter.reset()
    try:
        def _attempt() -> int:
            try:
                limiter.check("ci:concurrent:login", max_attempts=4, window_seconds=60)
                return 200
            except HTTPException as exc:
                return exc.status_code

        with ThreadPoolExecutor(max_workers=10) as pool:
            statuses = list(pool.map(lambda _: _attempt(), range(10)))

        assert statuses.count(200) == 4
        assert statuses.count(429) == 6
    finally:
        limiter.reset()




