from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.database import Base
from app.models import (
    Exercise,
    Meal,
    MealEntry,
    NutritionTarget,
    User,
    WorkoutExercise,
    WorkoutSession,
    WorkoutSet,
    XPLedger,
)


@pytest.fixture()
def db_session():
    """Provide an isolated in-memory SQLite session with foreign keys enabled."""
    engine = create_engine("sqlite+pysqlite:///:memory:", future=True)

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def test_all_expected_tables_registered_in_metadata() -> None:
    expected_tables = {
        "users",
        "exercises",
        "workout_sessions",
        "workout_exercises",
        "workout_sets",
        "meals",
        "meal_entries",
        "nutrition_targets",
        "xp_ledger",
    }
    assert expected_tables.issubset(set(Base.metadata.tables.keys()))


def test_user_uuid_pk_and_nullable_email(db_session: Session) -> None:
    user_no_email = User(display_name="Arnav")
    user_with_email = User(display_name="Coach", email="coach@evolv.fit")
    db_session.add_all([user_no_email, user_with_email])
    db_session.commit()

    assert isinstance(user_no_email.id, uuid.UUID)
    assert user_no_email.email is None
    assert user_with_email.email == "coach@evolv.fit"

    # Unique email constraint when non-null
    duplicate_email = User(display_name="Other", email="coach@evolv.fit")
    db_session.add(duplicate_email)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_workout_hierarchy_ordering_and_exercise_set_null(db_session: Session) -> None:
    user = User(display_name="Arnav")
    bench = Exercise(
        id="chest-barbell-bench",
        name="Barbell Bench Press",
        muscle_group="Chest",
        is_bodyweight=False,
    )
    pushup = Exercise(
        id="chest-push-up",
        name="Push-Up",
        muscle_group="Chest",
        is_bodyweight=True,
    )
    db_session.add_all([user, bench, pushup])
    db_session.flush()

    session_record = WorkoutSession(
        user_id=user.id,
        title="Push Day",
        status="active",
        started_at=datetime.now(timezone.utc),
    )
    db_session.add(session_record)
    db_session.flush()

    assert session_record.completed_at is None
    assert session_record.duration_seconds is None

    we_second = WorkoutExercise(
        workout_session_id=session_record.id,
        exercise_id=pushup.id,
        exercise_name_snapshot=pushup.name,
        muscle_group_snapshot=pushup.muscle_group,
        is_bodyweight_snapshot=pushup.is_bodyweight,
        position=1,
    )
    we_first = WorkoutExercise(
        workout_session_id=session_record.id,
        exercise_id=bench.id,
        exercise_name_snapshot=bench.name,
        muscle_group_snapshot=bench.muscle_group,
        is_bodyweight_snapshot=bench.is_bodyweight,
        position=0,
    )
    db_session.add_all([we_second, we_first])
    db_session.flush()

    set_2 = WorkoutSet(
        workout_exercise_id=we_first.id,
        set_number=2,
        repetitions=8,
        weight=Decimal("82.50"),
        is_completed=True,
    )
    set_1 = WorkoutSet(
        workout_exercise_id=we_first.id,
        set_number=1,
        repetitions=10,
        weight=Decimal("80.00"),
        is_completed=True,
    )
    bw_set = WorkoutSet(
        workout_exercise_id=we_second.id,
        set_number=1,
        repetitions=20,
        weight=None,
        is_completed=False,
    )
    db_session.add_all([set_2, set_1, bw_set])
    db_session.commit()

    db_session.expire_all()
    loaded = db_session.get(WorkoutSession, session_record.id)
    assert loaded is not None
    assert [ex.position for ex in loaded.exercises] == [0, 1]
    assert [s.set_number for s in loaded.exercises[0].sets] == [1, 2]
    assert loaded.exercises[1].sets[0].weight is None

    # Deleting catalogue exercise sets exercise_id=None while preserving snapshot
    db_session.delete(bench)
    db_session.commit()
    db_session.expire_all()

    preserved = db_session.get(WorkoutExercise, we_first.id)
    assert preserved is not None
    assert preserved.exercise_id is None
    assert preserved.exercise_name_snapshot == "Barbell Bench Press"

    # Deleting workout session cascades to workout_exercises and workout_sets
    db_session.delete(loaded)
    db_session.commit()
    assert db_session.scalars(select(WorkoutExercise)).all() == []
    assert db_session.scalars(select(WorkoutSet)).all() == []


def test_meal_and_entries_cascade_and_unique_date_category(db_session: Session) -> None:
    user = User(display_name="Arnav")
    db_session.add(user)
    db_session.flush()

    meal = Meal(
        user_id=user.id,
        category="Breakfast",
        meal_date=date(2026, 12, 1),
        logged_at=datetime.now(timezone.utc),
    )
    db_session.add(meal)
    db_session.flush()

    entry = MealEntry(
        meal_id=meal.id,
        food_name="Oats & Whey",
        quantity=Decimal("1.00"),
        quantity_unit="serving",
        calories=Decimal("420.00"),
        protein=Decimal("34.50"),
        carbohydrates=Decimal("48.00"),
        fats=Decimal("9.50"),
    )
    db_session.add(entry)
    db_session.commit()

    # Duplicate (user_id, meal_date, category) is rejected
    dup_meal = Meal(
        user_id=user.id,
        category="Breakfast",
        meal_date=date(2026, 12, 1),
        logged_at=datetime.now(timezone.utc),
    )
    db_session.add(dup_meal)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Deleting meal cascades to meal_entries
    loaded_meal = db_session.get(Meal, meal.id)
    assert loaded_meal is not None
    db_session.delete(loaded_meal)
    db_session.commit()
    assert db_session.scalars(select(MealEntry)).all() == []


def test_nutrition_target_one_to_one_per_user(db_session: Session) -> None:
    user = User(display_name="Arnav")
    db_session.add(user)
    db_session.flush()

    target = NutritionTarget(
        user_id=user.id,
        daily_calories=Decimal("2400.00"),
        protein_target=Decimal("180.00"),
        carbohydrates_target=None,
        fats_target=Decimal("70.00"),
    )
    db_session.add(target)
    db_session.commit()

    second_target = NutritionTarget(
        user_id=user.id,
        daily_calories=Decimal("2600.00"),
    )
    db_session.add(second_target)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_xp_ledger_uniqueness_and_independence_from_deleted_sources(
    db_session: Session,
) -> None:
    user_a = User(display_name="Arnav")
    user_b = User(display_name="Riya")
    db_session.add_all([user_a, user_b])
    db_session.flush()

    now = datetime.now(timezone.utc)
    workout = WorkoutSession(
        user_id=user_a.id,
        title="Leg Day",
        status="completed",
        started_at=now,
        completed_at=now,
        duration_seconds=2700,
    )
    meal = Meal(
        user_id=user_a.id,
        category="Lunch",
        meal_date=date(2026, 12, 1),
        logged_at=now,
    )
    db_session.add_all([workout, meal])
    db_session.flush()

    xp_workout = XPLedger(
        user_id=user_a.id,
        event_key=f"workout_completed:{workout.id}",
        event_type="workout_completed",
        source_type="workout",
        source_id=str(workout.id),
        xp_amount=100,
        description="Completed Leg Day",
        activity_at=now,
    )
    xp_meal = XPLedger(
        user_id=user_a.id,
        event_key=f"meal_logged:{meal.id}",
        event_type="meal_logged",
        source_type="meal",
        source_id=None,
        xp_amount=25,
        description="Logged Lunch",
        activity_at=now,
    )
    db_session.add_all([xp_workout, xp_meal])
    db_session.commit()

    # Duplicate (user_id, event_key) is rejected
    dup_xp = XPLedger(
        user_id=user_a.id,
        event_key=f"workout_completed:{workout.id}",
        event_type="workout_completed",
        source_type="workout",
        source_id=str(workout.id),
        xp_amount=100,
        description="Duplicate reward",
        activity_at=now,
    )
    db_session.add(dup_xp)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Same event_key for a different user is allowed
    other_user_xp = XPLedger(
        user_id=user_b.id,
        event_key=f"workout_completed:{workout.id}",
        event_type="workout_completed",
        source_type="workout",
        source_id=str(workout.id),
        xp_amount=100,
        description="User B reward",
        activity_at=now,
    )
    db_session.add(other_user_xp)
    db_session.commit()

    # Deleting source workout and meal must NOT delete earned XP ledger rows
    db_session.delete(workout)
    db_session.delete(meal)
    db_session.commit()

    remaining_xp = db_session.scalars(
        select(XPLedger).where(XPLedger.user_id == user_a.id)
    ).all()
    assert len(remaining_xp) == 2
    assert {row.event_type for row in remaining_xp} == {
        "workout_completed",
        "meal_logged",
    }


@pytest.mark.parametrize(
    "factory",
    [
        lambda u, w, m: Exercise(
            id="bad-muscle",
            name="Invalid",
            muscle_group="Forearms",
            is_bodyweight=False,
        ),
        lambda u, w, m: WorkoutSession(
            user_id=u.id,
            title="Bad Status",
            status="paused",
            started_at=datetime.now(timezone.utc),
        ),
        lambda u, w, m: WorkoutSession(
            user_id=u.id,
            title="Incomplete Completed",
            status="completed",
            started_at=datetime.now(timezone.utc),
            completed_at=None,
            duration_seconds=None,
        ),
        lambda u, w, m: WorkoutSession(
            user_id=u.id,
            title="Negative Duration",
            status="active",
            started_at=datetime.now(timezone.utc),
            duration_seconds=-10,
        ),
        lambda u, w, m: WorkoutExercise(
            workout_session_id=w.id,
            exercise_name_snapshot="Squat",
            muscle_group_snapshot="Legs",
            is_bodyweight_snapshot=False,
            position=-1,
        ),
        lambda u, w, m: Meal(
            user_id=u.id,
            category="Midnight",
            meal_date=date(2026, 12, 1),
            logged_at=datetime.now(timezone.utc),
        ),
        lambda u, w, m: MealEntry(
            meal_id=m.id,
            food_name="Bad Qty",
            quantity=Decimal("0"),
            quantity_unit="g",
            calories=Decimal("100"),
            protein=Decimal("10"),
            carbohydrates=Decimal("10"),
            fats=Decimal("2"),
        ),
        lambda u, w, m: MealEntry(
            meal_id=m.id,
            food_name="Bad Unit",
            quantity=Decimal("100"),
            quantity_unit="oz",
            calories=Decimal("100"),
            protein=Decimal("10"),
            carbohydrates=Decimal("10"),
            fats=Decimal("2"),
        ),
        lambda u, w, m: MealEntry(
            meal_id=m.id,
            food_name="Negative Calories",
            quantity=Decimal("100"),
            quantity_unit="g",
            calories=Decimal("-1"),
            protein=Decimal("10"),
            carbohydrates=Decimal("10"),
            fats=Decimal("2"),
        ),
        lambda u, w, m: NutritionTarget(
            user_id=u.id,
            daily_calories=Decimal("0"),
        ),
        lambda u, w, m: XPLedger(
            user_id=u.id,
            event_key="bad-xp",
            event_type="workout_completed",
            source_type="workout",
            xp_amount=0,
            description="Zero XP",
            activity_at=datetime.now(timezone.utc),
        ),
        lambda u, w, m: XPLedger(
            user_id=u.id,
            event_key="bad-event",
            event_type="streak_bonus",
            source_type="workout",
            xp_amount=50,
            description="Invalid event",
            activity_at=datetime.now(timezone.utc),
        ),
    ],
)
def test_check_constraints_reject_invalid_values(db_session: Session, factory) -> None:
    user = User(display_name="Arnav")
    db_session.add(user)
    db_session.flush()

    workout = WorkoutSession(
        user_id=user.id,
        title="Base",
        status="active",
        started_at=datetime.now(timezone.utc),
    )
    meal = Meal(
        user_id=user.id,
        category="Dinner",
        meal_date=date(2026, 12, 1),
        logged_at=datetime.now(timezone.utc),
    )
    db_session.add_all([workout, meal])
    db_session.commit()

    bad_row = factory(user, workout, meal)
    db_session.add(bad_row)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()
