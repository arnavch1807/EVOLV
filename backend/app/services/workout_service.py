from __future__ import annotations

import uuid
from datetime import date, datetime, time, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.mixins import utc_now
from app.models.workout import Exercise, WorkoutExercise, WorkoutSession, WorkoutSet
from app.schemas.workout import (
    WorkoutExerciseResponse,
    WorkoutSessionDetailResponse,
    WorkoutSessionSummaryResponse,
    WorkoutSetResponse,
)
from app.schemas.xp import XPAwardResult
from app.services.xp_service import award_workout_xp_in_tx


class WorkoutNotFoundError(LookupError):
    """Raised when a workout, workout exercise, set, or catalogue exercise is missing."""


class WorkoutConflictError(RuntimeError):
    """Raised when an operation conflicts with the current workout or session state."""


class WorkoutValidationError(ValueError):
    """Raised when business-rule validation fails (e.g., completing an empty workout)."""


def _ensure_utc(dt: datetime) -> datetime:
    """Normalize naive datetimes (such as SQLite round-trips) to UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _load_workout_options():
    return selectinload(WorkoutSession.exercises).selectinload(WorkoutExercise.sets)


def _get_owned_workout(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    *,
    with_children: bool = False,
) -> WorkoutSession:
    stmt = select(WorkoutSession).where(
        WorkoutSession.id == workout_id,
        WorkoutSession.user_id == user_id,
    )
    if with_children:
        stmt = stmt.options(_load_workout_options())

    workout = db.scalar(stmt)
    if workout is None:
        raise WorkoutNotFoundError("Workout session was not found.")
    return workout


def _require_active(workout: WorkoutSession) -> None:
    if workout.status != "active":
        raise WorkoutConflictError(
            f"Workout session is '{workout.status}' and cannot be modified."
        )


def _find_workout_exercise(
    workout: WorkoutSession,
    workout_exercise_id: uuid.UUID,
) -> WorkoutExercise:
    for exercise in workout.exercises:
        if exercise.id == workout_exercise_id:
            return exercise
    raise WorkoutNotFoundError("Workout exercise was not found.")


def _find_workout_set(
    workout_exercise: WorkoutExercise,
    set_id: uuid.UUID,
) -> WorkoutSet:
    for workout_set in workout_exercise.sets:
        if workout_set.id == set_id:
            return workout_set
    raise WorkoutNotFoundError("Workout set was not found.")


def _compute_stats(workout: WorkoutSession) -> tuple[int, int, int, float]:
    exercise_count = len(workout.exercises)
    total_sets = 0
    completed_sets = 0
    total_volume_kg = 0.0

    for ex in workout.exercises:
        for workout_set in ex.sets:
            total_sets += 1
            if workout_set.is_completed:
                completed_sets += 1
                reps = max(0, workout_set.repetitions)
                weight = float(workout_set.weight) if workout_set.weight is not None else 0.0
                total_volume_kg += reps * max(0.0, weight)

    return exercise_count, total_sets, completed_sets, round(total_volume_kg, 1)


def to_workout_summary(workout: WorkoutSession) -> WorkoutSessionSummaryResponse:
    """Convert an ORM WorkoutSession into a summary response."""
    exercise_count, total_sets, completed_sets, total_volume_kg = _compute_stats(workout)
    return WorkoutSessionSummaryResponse(
        id=workout.id,
        title=workout.title,
        status=workout.status,  # type: ignore[arg-type]
        started_at=workout.started_at,
        completed_at=workout.completed_at,
        duration_seconds=workout.duration_seconds,
        exercise_count=exercise_count,
        total_sets=total_sets,
        completed_sets=completed_sets,
        total_volume_kg=total_volume_kg,
    )


def to_workout_detail(
    workout: WorkoutSession,
    *,
    xp_award: XPAwardResult | None = None,
) -> WorkoutSessionDetailResponse:
    """Convert an ORM WorkoutSession into a detailed response with ordered children."""
    summary = to_workout_summary(workout)
    exercises = [
        WorkoutExerciseResponse(
            id=ex.id,
            exercise_id=ex.exercise_id,
            name=ex.exercise_name_snapshot,
            muscle_group=ex.muscle_group_snapshot,  # type: ignore[arg-type]
            is_bodyweight=ex.is_bodyweight_snapshot,
            position=ex.position,
            sets=[
                WorkoutSetResponse.model_validate(workout_set)
                for workout_set in sorted(ex.sets, key=lambda s: s.set_number)
            ],
        )
        for ex in sorted(workout.exercises, key=lambda item: item.position)
    ]
    award = xp_award or XPAwardResult()
    return WorkoutSessionDetailResponse(
        **summary.model_dump(),
        exercises=exercises,
        xp_awarded=award.xp_awarded,
        xp_amount=award.xp_amount,
        xp_event_key=award.xp_event_key,
    )


def start_workout(
    db: Session,
    user_id: uuid.UUID,
    *,
    title: str,
) -> WorkoutSession:
    """Create a new active workout session if the user does not already have one."""
    existing_active_id = db.scalar(
        select(WorkoutSession.id).where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.status == "active",
        )
    )
    if existing_active_id is not None:
        raise WorkoutConflictError("An active workout session already exists.")

    workout = WorkoutSession(
        user_id=user_id,
        title=title,
        status="active",
        started_at=utc_now(),
    )
    db.add(workout)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise WorkoutConflictError("An active workout session already exists.") from exc
    return _get_owned_workout(db, user_id, workout.id, with_children=True)


def get_active_workout(db: Session, user_id: uuid.UUID) -> WorkoutSession | None:
    """Return the user's current active workout with exercises and sets, or None."""
    stmt = (
        select(WorkoutSession)
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.status == "active",
        )
        .options(_load_workout_options())
    )
    return db.scalar(stmt)


def get_workout_detail(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
) -> WorkoutSession:
    """Return one owned workout session with its ordered exercises and sets."""
    return _get_owned_workout(db, user_id, workout_id, with_children=True)


def add_exercise_to_workout(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    *,
    exercise_id: str,
) -> WorkoutExercise:
    """Add a catalogue exercise to an active workout, preserving historical snapshots."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)

    catalogue_exercise = db.get(Exercise, exercise_id)
    if catalogue_exercise is None:
        raise WorkoutNotFoundError(f"Exercise '{exercise_id}' was not found.")

    if any(ex.exercise_id == exercise_id for ex in workout.exercises):
        raise WorkoutConflictError(
            f"Exercise '{exercise_id}' is already added to this workout."
        )

    next_position = len(workout.exercises)
    workout_exercise = WorkoutExercise(
        workout_session_id=workout.id,
        exercise_id=catalogue_exercise.id,
        exercise_name_snapshot=catalogue_exercise.name,
        muscle_group_snapshot=catalogue_exercise.muscle_group,
        is_bodyweight_snapshot=catalogue_exercise.is_bodyweight,
        position=next_position,
    )
    db.add(workout_exercise)
    db.commit()
    db.refresh(workout_exercise)
    return workout_exercise


def remove_exercise_from_workout(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
) -> None:
    """Remove an exercise (and its child sets) from an active workout and re-index."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)
    target = _find_workout_exercise(workout, workout_exercise_id)

    db.delete(target)
    db.flush()

    remaining = [ex for ex in workout.exercises if ex.id != workout_exercise_id]
    for index, ex in enumerate(sorted(remaining, key=lambda item: item.position)):
        ex.position = index

    db.commit()


def add_set_to_exercise(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    *,
    repetitions: int,
    weight: Decimal | None,
    is_completed: bool,
) -> WorkoutSet:
    """Append a new set with deterministic 1-based set_number to an active workout exercise."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)
    workout_exercise = _find_workout_exercise(workout, workout_exercise_id)

    next_set_number = len(workout_exercise.sets) + 1
    workout_set = WorkoutSet(
        workout_exercise_id=workout_exercise.id,
        set_number=next_set_number,
        repetitions=repetitions,
        weight=weight,
        is_completed=is_completed,
    )
    db.add(workout_set)
    db.commit()
    db.refresh(workout_set)
    return workout_set


def update_set(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    set_id: uuid.UUID,
    *,
    fields_set: set[str],
    repetitions: int | None,
    weight: Decimal | None,
    is_completed: bool | None,
) -> WorkoutSet:
    """Update supported fields on an active workout's set, preserving omitted fields."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)
    workout_exercise = _find_workout_exercise(workout, workout_exercise_id)
    workout_set = _find_workout_set(workout_exercise, set_id)

    if "repetitions" in fields_set and repetitions is not None:
        workout_set.repetitions = repetitions
    if "weight" in fields_set:
        workout_set.weight = weight
    if "is_completed" in fields_set and is_completed is not None:
        workout_set.is_completed = is_completed

    db.commit()
    db.refresh(workout_set)
    return workout_set


def delete_set(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    set_id: uuid.UUID,
) -> None:
    """Delete a set from an active workout exercise and renumber remaining sets."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)
    workout_exercise = _find_workout_exercise(workout, workout_exercise_id)
    workout_set = _find_workout_set(workout_exercise, set_id)

    db.delete(workout_set)
    db.flush()

    remaining = [s for s in workout_exercise.sets if s.id != set_id]
    for index, item in enumerate(sorted(remaining, key=lambda s: s.set_number)):
        item.set_number = index + 1

    db.commit()


def complete_workout(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
) -> tuple[WorkoutSession, XPAwardResult]:
    """Validate completion rules, award XP, and commit workout completion atomically."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)

    if len(workout.exercises) == 0:
        raise WorkoutValidationError(
            "Add at least one exercise before completing your workout."
        )

    _ex_count, _total_sets, completed_sets, _volume = _compute_stats(workout)
    if completed_sets == 0:
        raise WorkoutValidationError(
            "Mark at least one set as completed before completing your workout."
        )

    has_invalid_completed_reps = any(
        workout_set.is_completed and workout_set.repetitions <= 0
        for ex in workout.exercises
        for workout_set in ex.sets
    )
    if has_invalid_completed_reps:
        raise WorkoutValidationError(
            "Completed sets must have at least 1 repetition."
        )

    completed_at = utc_now()
    started_at_utc = _ensure_utc(workout.started_at)
    duration_seconds = max(0, int((completed_at - started_at_utc).total_seconds()))

    workout.status = "completed"
    workout.completed_at = completed_at
    workout.duration_seconds = duration_seconds
    db.flush()

    xp_award = award_workout_xp_in_tx(db, user_id=user_id, workout=workout)
    db.commit()
    return _get_owned_workout(db, user_id, workout.id, with_children=True), xp_award


def cancel_workout(
    db: Session,
    user_id: uuid.UUID,
    workout_id: uuid.UUID,
) -> WorkoutSession:
    """Cancel an active workout session without marking it completed."""
    workout = _get_owned_workout(db, user_id, workout_id, with_children=True)
    _require_active(workout)

    workout.status = "cancelled"
    db.commit()
    return _get_owned_workout(db, user_id, workout.id, with_children=True)


def list_workout_history(
    db: Session,
    user_id: uuid.UUID,
    *,
    limit: int,
    offset: int,
    start_date: date | None = None,
    end_date: date | None = None,
) -> tuple[list[WorkoutSession], int]:
    """Return paginated completed workouts ordered newest-first."""
    stmt = select(WorkoutSession).where(
        WorkoutSession.user_id == user_id,
        WorkoutSession.status == "completed",
    )

    if start_date is not None:
        start_dt = datetime.combine(start_date, time.min, tzinfo=timezone.utc)
        stmt = stmt.where(WorkoutSession.completed_at >= start_dt)

    if end_date is not None:
        end_dt = datetime.combine(end_date, time.max, tzinfo=timezone.utc)
        stmt = stmt.where(WorkoutSession.completed_at <= end_dt)

    count_stmt = select(func.count()).select_from(stmt.subquery())
    total = db.scalar(count_stmt) or 0

    rows = db.scalars(
        stmt.options(_load_workout_options())
        .order_by(
            WorkoutSession.completed_at.desc(),
            WorkoutSession.created_at.desc(),
            WorkoutSession.id.desc(),
        )
        .offset(offset)
        .limit(limit)
    ).all()

    return list(rows), total
