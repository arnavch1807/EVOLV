from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.migration import LegacyMigrationRecord
from app.models.nutrition import Meal, MealEntry, NutritionTarget
from app.models.workout import Exercise, WorkoutExercise, WorkoutSession, WorkoutSet
from app.models.xp import XPLedger
from app.schemas.migration import (
    LegacyMealInput,
    LegacyMigrationImportRequest,
    LegacyMigrationResultResponse,
    LegacyMigrationStatusResponse,
    LegacyNutritionTargetInput,
    LegacyWorkoutInput,
    SkippedMigrationItem,
)


class MigrationConflictError(RuntimeError):
    """Raised when a migration_id is reused with a different payload."""


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_payload_hash(payload: LegacyMigrationImportRequest) -> str:
    canonical = payload.model_dump(mode="json", exclude={"migration_id"})
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _normalize_entries_signature(
    entries: list[tuple[str, Decimal, str, Decimal, Decimal, Decimal, Decimal]],
) -> list[tuple[str, str, str, str, str, str, str]]:
    return sorted(
        (
            name.strip(),
            f"{Decimal(qty):.2f}",
            unit,
            f"{Decimal(cal):.2f}",
            f"{Decimal(pro):.2f}",
            f"{Decimal(carb):.2f}",
            f"{Decimal(fat):.2f}",
        )
        for name, qty, unit, cal, pro, carb, fat in entries
    )


def _add_workout_to_session(
    db: Session,
    user_id: uuid.UUID,
    w: LegacyWorkoutInput,
    known_exercise_ids: set[str],
) -> WorkoutSession:
    workout_uuid = uuid.uuid4()
    session_obj = WorkoutSession(
        id=workout_uuid,
        user_id=user_id,
        title=w.title.strip() or "Training Session",
        status=w.status,
        started_at=_ensure_utc(w.started_at),
        completed_at=_ensure_utc(w.completed_at) if w.completed_at else None,
        duration_seconds=w.duration_seconds,
    )
    for ex_idx, ex in enumerate(w.exercises):
        ex_record = WorkoutExercise(
            id=uuid.uuid4(),
            workout_session_id=workout_uuid,
            exercise_id=ex.exercise_id if ex.exercise_id in known_exercise_ids else None,
            exercise_name_snapshot=ex.name.strip(),
            muscle_group_snapshot=ex.muscle_group,
            is_bodyweight_snapshot=ex.is_bodyweight,
            position=ex_idx,
        )
        for s_idx, s in enumerate(ex.sets):
            weight_val = (
                None
                if ex.is_bodyweight and (s.weight_kg is None or s.weight_kg == Decimal("0"))
                else s.weight_kg
            )
            ex_record.sets.append(
                WorkoutSet(
                    id=uuid.uuid4(),
                    workout_exercise_id=ex_record.id,
                    set_number=s.set_number if s.set_number >= 1 else s_idx + 1,
                    repetitions=s.repetitions,
                    weight=weight_val,
                    is_completed=s.is_completed,
                )
            )
        session_obj.exercises.append(ex_record)

    db.add(session_obj)
    return session_obj


def import_legacy_v1_data(
    db: Session,
    user_id: uuid.UUID,
    payload: LegacyMigrationImportRequest,
) -> LegacyMigrationResultResponse:
    """
    Atomically import legacy localStorage v1 data into the backend database.

    - Preserves historical workouts, meals, targets, and XP ledger entries.
    - Never triggers duplicate automatic XP awards.
    - Never overwrites existing backend records.
    - Idempotent across retries sharing `(user_id, migration_id)` and payload hash.
    """
    payload_hash = _compute_payload_hash(payload)

    existing_record = db.scalar(
        select(LegacyMigrationRecord).where(
            LegacyMigrationRecord.user_id == user_id,
            LegacyMigrationRecord.migration_id == payload.migration_id,
        )
    )
    if existing_record is not None:
        if existing_record.payload_hash != payload_hash:
            raise MigrationConflictError(
                "Migration ID already exists with a different payload."
            )
        replay_data = json.loads(existing_record.summary_json)
        replay_data["idempotent_replay"] = True
        return LegacyMigrationResultResponse.model_validate(replay_data)

    known_exercise_ids = set(db.scalars(select(Exercise.id)).all())

    existing_workouts = db.scalars(
        select(WorkoutSession).where(WorkoutSession.user_id == user_id)
    ).all()
    has_active_workout = any(w.status == "active" for w in existing_workouts)
    existing_workout_sigs: dict[tuple[datetime, str, str], uuid.UUID] = {
        (_ensure_utc(w.started_at), w.title, w.status): w.id
        for w in existing_workouts
    }

    existing_meals = db.scalars(
        select(Meal)
        .where(Meal.user_id == user_id)
        .options(selectinload(Meal.entries))
    ).all()
    existing_meals_by_key = {(m.meal_date, m.category): m for m in existing_meals}

    existing_target = db.scalar(
        select(NutritionTarget).where(NutritionTarget.user_id == user_id)
    )
    existing_xp_keys = set(
        db.scalars(
            select(XPLedger.event_key).where(XPLedger.user_id == user_id)
        ).all()
    )

    skipped: list[SkippedMigrationItem] = []
    workout_id_map: dict[str, uuid.UUID] = {}
    meal_id_map: dict[str, uuid.UUID] = {}
    meal_date_cat_to_id: dict[str, uuid.UUID] = {
        f"{m.meal_date.isoformat()}:{m.category}": m.id for m in existing_meals
    }

    imported_workouts = 0
    imported_active = False
    imported_meals = 0
    imported_entries = 0
    imported_targets = False
    imported_xp = 0

    # 1. Workout history
    seen_workout_legacy_ids: set[str] = set()
    for w in payload.workout_history:
        if w.legacy_id in seen_workout_legacy_ids:
            skipped.append(
                SkippedMigrationItem(
                    entity_type="workout",
                    legacy_id=w.legacy_id,
                    reason="Duplicate legacy workout ID in payload.",
                    status="skipped",
                )
            )
            continue
        seen_workout_legacy_ids.add(w.legacy_id)

        if w.status == "completed" and (
            w.completed_at is None or w.duration_seconds is None
        ):
            skipped.append(
                SkippedMigrationItem(
                    entity_type="workout",
                    legacy_id=w.legacy_id,
                    reason="Completed workout is missing completed_at or duration_seconds.",
                    status="skipped",
                )
            )
            continue

        sig = (_ensure_utc(w.started_at), w.title.strip() or "Training Session", w.status)
        if sig in existing_workout_sigs:
            workout_id_map[w.legacy_id] = existing_workout_sigs[sig]
            skipped.append(
                SkippedMigrationItem(
                    entity_type="workout",
                    legacy_id=w.legacy_id,
                    reason="Matching workout already exists in backend.",
                    status="already_present",
                )
            )
            continue

        created_w = _add_workout_to_session(db, user_id, w, known_exercise_ids)
        workout_id_map[w.legacy_id] = created_w.id
        existing_workout_sigs[sig] = created_w.id
        imported_workouts += 1

    # 2. Active workout
    if payload.active_workout is not None:
        aw = payload.active_workout
        if has_active_workout:
            skipped.append(
                SkippedMigrationItem(
                    entity_type="active_workout",
                    legacy_id=aw.legacy_id,
                    reason="An active workout already exists in backend; local active session preserved.",
                    status="conflict",
                )
            )
        else:
            aw_fixed = aw.model_copy(update={"status": "active", "completed_at": None})
            created_aw = _add_workout_to_session(
                db, user_id, aw_fixed, known_exercise_ids
            )
            workout_id_map[aw.legacy_id] = created_aw.id
            imported_active = True

    # 3. Meals & entries
    seen_meal_keys: set[tuple[object, str]] = set()
    for m in payload.meals:
        key = (m.meal_date, m.category)
        if key in seen_meal_keys:
            skipped.append(
                SkippedMigrationItem(
                    entity_type="meal",
                    legacy_id=m.legacy_id,
                    reason="Duplicate meal category/date in legacy payload.",
                    status="conflict",
                )
            )
            continue
        seen_meal_keys.add(key)

        incoming_sig = _normalize_entries_signature(
            [
                (
                    e.food_name,
                    e.quantity,
                    e.quantity_unit,
                    e.calories,
                    e.protein,
                    e.carbohydrates,
                    e.fats,
                )
                for e in m.entries
            ]
        )

        if key in existing_meals_by_key:
            existing_m = existing_meals_by_key[key]
            existing_sig = _normalize_entries_signature(
                [
                    (
                        e.food_name,
                        e.quantity,
                        e.quantity_unit,
                        e.calories,
                        e.protein,
                        e.carbohydrates,
                        e.fats,
                    )
                    for e in existing_m.entries
                ]
            )
            meal_id_map[m.legacy_id] = existing_m.id
            if incoming_sig == existing_sig:
                skipped.append(
                    SkippedMigrationItem(
                        entity_type="meal",
                        legacy_id=m.legacy_id,
                        reason="Identical meal already exists in backend.",
                        status="already_present",
                    )
                )
            else:
                skipped.append(
                    SkippedMigrationItem(
                        entity_type="meal",
                        legacy_id=m.legacy_id,
                        reason="A different meal already exists for this date and category.",
                        status="conflict",
                    )
                )
            continue

        meal_uuid = uuid.uuid4()
        meal_obj = Meal(
            id=meal_uuid,
            user_id=user_id,
            category=m.category,
            meal_date=m.meal_date,
            logged_at=_ensure_utc(m.logged_at),
            notes=m.notes,
        )
        for e in m.entries:
            meal_obj.entries.append(
                MealEntry(
                    id=uuid.uuid4(),
                    meal_id=meal_uuid,
                    food_name=e.food_name.strip(),
                    quantity=e.quantity,
                    quantity_unit=e.quantity_unit,
                    calories=e.calories,
                    protein=e.protein,
                    carbohydrates=e.carbohydrates,
                    fats=e.fats,
                    notes=e.notes,
                )
            )
            imported_entries += 1

        db.add(meal_obj)
        meal_id_map[m.legacy_id] = meal_uuid
        meal_date_cat_to_id[f"{m.meal_date.isoformat()}:{m.category}"] = meal_uuid
        imported_meals += 1

    # 4. Nutrition targets
    if payload.nutrition_targets is not None:
        t = payload.nutrition_targets
        has_any = any(
            v is not None
            for v in (
                t.daily_calories,
                t.protein_target,
                t.carbohydrates_target,
                t.fats_target,
            )
        )
        if has_any:
            if existing_target is not None:
                same_targets = (
                    existing_target.daily_calories == t.daily_calories
                    and existing_target.protein_target == t.protein_target
                    and existing_target.carbohydrates_target == t.carbohydrates_target
                    and existing_target.fats_target == t.fats_target
                )
                skipped.append(
                    SkippedMigrationItem(
                        entity_type="nutrition_targets",
                        legacy_id="nutrition_targets",
                        reason=(
                            "Identical nutrition targets already exist in backend."
                            if same_targets
                            else "Different nutrition targets already exist in backend."
                        ),
                        status="already_present" if same_targets else "conflict",
                    )
                )
            else:
                db.add(
                    NutritionTarget(
                        id=uuid.uuid4(),
                        user_id=user_id,
                        daily_calories=t.daily_calories,
                        protein_target=t.protein_target,
                        carbohydrates_target=t.carbohydrates_target,
                        fats_target=t.fats_target,
                    )
                )
                imported_targets = True

    # 5. XP ledger events (direct immutable preservation; never trigger automatic XP awards)
    for ev in payload.xp_events:
        if ev.event_type == "workout_completed":
            mapped_w_id = workout_id_map.get(ev.source_key)
            if mapped_w_id is None:
                skipped.append(
                    SkippedMigrationItem(
                        entity_type="xp_event",
                        legacy_id=ev.legacy_id,
                        reason="Orphaned workout XP event: source workout was not imported or found.",
                        status="skipped",
                    )
                )
                continue
            event_key = f"workout:{mapped_w_id}"
            source_type = "workout"
            source_id = str(mapped_w_id)
        else:
            mapped_m_id = meal_date_cat_to_id.get(ev.source_key)
            if mapped_m_id is None:
                skipped.append(
                    SkippedMigrationItem(
                        entity_type="xp_event",
                        legacy_id=ev.legacy_id,
                        reason="Orphaned meal XP event: source meal for date/category was not imported or found.",
                        status="skipped",
                    )
                )
                continue
            event_key = f"meal:{ev.source_key}"
            source_type = "meal"
            source_id = str(mapped_m_id)

        if event_key in existing_xp_keys:
            skipped.append(
                SkippedMigrationItem(
                    entity_type="xp_event",
                    legacy_id=ev.legacy_id,
                    reason="XP event already exists in backend ledger.",
                    status="already_present",
                )
            )
            continue

        db.add(
            XPLedger(
                id=uuid.uuid4(),
                user_id=user_id,
                event_key=event_key,
                event_type=ev.event_type,
                source_type=source_type,
                source_id=source_id,
                xp_amount=ev.xp_amount,
                description=ev.description,
                activity_at=_ensure_utc(ev.activity_at),
                created_at=_ensure_utc(ev.awarded_at),
            )
        )
        existing_xp_keys.add(event_key)
        imported_xp += 1

    result = LegacyMigrationResultResponse(
        migration_id=payload.migration_id,
        format_version=payload.format_version,
        status="completed",
        idempotent_replay=False,
        imported_workouts=imported_workouts,
        imported_active_workout=imported_active,
        imported_meals=imported_meals,
        imported_meal_entries=imported_entries,
        imported_targets=imported_targets,
        imported_xp_events=imported_xp,
        skipped_items=skipped,
        workout_id_map=workout_id_map,
        meal_id_map=meal_id_map,
    )

    db.add(
        LegacyMigrationRecord(
            user_id=user_id,
            migration_id=payload.migration_id,
            format_version=payload.format_version,
            payload_hash=payload_hash,
            status="completed",
            summary_json=result.model_dump_json(),
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        concurrent_record = db.scalar(
            select(LegacyMigrationRecord).where(
                LegacyMigrationRecord.user_id == user_id,
                LegacyMigrationRecord.migration_id == payload.migration_id,
            )
        )
        if concurrent_record is not None:
            if concurrent_record.payload_hash != payload_hash:
                raise MigrationConflictError(
                    "Migration ID already exists with a different payload."
                )
            replay_data = json.loads(concurrent_record.summary_json)
            replay_data["idempotent_replay"] = True
            return LegacyMigrationResultResponse.model_validate(replay_data)
        raise

    return result


def get_legacy_migration_status(
    db: Session,
    user_id: uuid.UUID,
    *,
    migration_id: str | None = None,
) -> LegacyMigrationStatusResponse:
    """Return authoritative backend counts and completion status for a user."""
    record_stmt = select(LegacyMigrationRecord).where(
        LegacyMigrationRecord.user_id == user_id
    )
    if migration_id:
        record_stmt = record_stmt.where(
            LegacyMigrationRecord.migration_id == migration_id
        )
    else:
        record_stmt = record_stmt.order_by(LegacyMigrationRecord.created_at.desc())

    record = db.scalar(record_stmt.limit(1))
    result = (
        LegacyMigrationResultResponse.model_validate_json(record.summary_json)
        if record is not None
        else None
    )

    workout_count = (
        db.scalar(
            select(func.count(WorkoutSession.id)).where(
                WorkoutSession.user_id == user_id,
                WorkoutSession.status.in_(("completed", "cancelled")),
            )
        )
        or 0
    )
    has_active = (
        db.scalar(
            select(WorkoutSession.id).where(
                WorkoutSession.user_id == user_id,
                WorkoutSession.status == "active",
            )
        )
        is not None
    )
    meal_count = (
        db.scalar(
            select(func.count(Meal.id)).where(Meal.user_id == user_id)
        )
        or 0
    )
    meal_entry_count = (
        db.scalar(
            select(func.count(MealEntry.id))
            .join(Meal, MealEntry.meal_id == Meal.id)
            .where(Meal.user_id == user_id)
        )
        or 0
    )
    has_targets = (
        db.scalar(
            select(NutritionTarget.id).where(NutritionTarget.user_id == user_id)
        )
        is not None
    )
    xp_count, xp_total = db.execute(
        select(
            func.count(XPLedger.id),
            func.coalesce(func.sum(XPLedger.xp_amount), 0),
        ).where(XPLedger.user_id == user_id)
    ).one()

    return LegacyMigrationStatusResponse(
        migration_id=record.migration_id if record is not None else migration_id,
        completed=record is not None,
        result=result,
        backend_workout_count=int(workout_count),
        backend_has_active_workout=has_active,
        backend_meal_count=int(meal_count),
        backend_meal_entry_count=int(meal_entry_count),
        backend_has_targets=has_targets,
        backend_xp_event_count=int(xp_count or 0),
        backend_total_xp=int(xp_total or 0),
    )
