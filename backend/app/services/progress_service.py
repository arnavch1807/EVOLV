from __future__ import annotations

import uuid
from datetime import date, datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.nutrition import Meal, MealEntry
from app.models.workout import WorkoutExercise, WorkoutSession, WorkoutSet
from app.schemas.progress import (
    AggregationInterval,
    NutritionProgressPoint,
    NutritionProgressResponse,
    ProgressOverviewResponse,
    WorkoutProgressBucket,
    WorkoutProgressResponse,
)
from app.services import nutrition_service, xp_service

MAX_RANGE_DAYS = 366
_DECIMAL_ONE_PLACE = Decimal("0.1")


class ProgressValidationError(ValueError):
    """Raised when date range parameters are invalid."""


class InvalidTimezoneError(ValueError):
    """Raised when an unknown IANA timezone identifier is supplied."""


def parse_timezone(tz_name: str) -> ZoneInfo:
    """Validate and return a ZoneInfo object for an IANA timezone name."""
    try:
        return ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError, KeyError) as exc:
        raise InvalidTimezoneError(f"Invalid IANA timezone '{tz_name}'.") from exc


def resolve_date_range(
    start_date: date | None,
    end_date: date | None,
    *,
    tz: ZoneInfo,
    default_days: int = 30,
) -> tuple[date, date]:
    """Resolve and validate an inclusive [start_date, end_date] calendar window."""
    today_local = datetime.now(tz).date()
    resolved_end = end_date or today_local
    resolved_start = start_date or (resolved_end - timedelta(days=default_days - 1))

    if resolved_end < resolved_start:
        raise ProgressValidationError("end_date cannot be earlier than start_date.")

    if (resolved_end - resolved_start).days + 1 > MAX_RANGE_DAYS:
        raise ProgressValidationError(
            f"Date range cannot exceed {MAX_RANGE_DAYS} days."
        )

    return resolved_start, resolved_end


def local_date_range_to_utc_bounds(
    start_date: date,
    end_date: date,
    tz: ZoneInfo,
) -> tuple[datetime, datetime]:
    """
    Convert an inclusive local date range [start_date, end_date] into a half-open
    UTC datetime interval [start_utc, end_exclusive_utc).
    """
    start_utc = datetime.combine(start_date, time.min, tzinfo=tz).astimezone(timezone.utc)
    end_exclusive_utc = datetime.combine(
        end_date + timedelta(days=1), time.min, tzinfo=tz
    ).astimezone(timezone.utc)
    return start_utc, end_exclusive_utc


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _round_decimal(value: Decimal) -> Decimal:
    return value.quantize(_DECIMAL_ONE_PLACE, rounding=ROUND_HALF_UP)


def _build_buckets(
    start_date: date,
    end_date: date,
    interval: AggregationInterval,
) -> list[tuple[date, date, str]]:
    """Generate continuous, ordered (period_start, period_end, label) buckets."""
    buckets: list[tuple[date, date, str]] = []
    if interval == "day":
        cursor = start_date
        while cursor <= end_date:
            buckets.append((cursor, cursor, cursor.isoformat()))
            cursor += timedelta(days=1)
        return buckets

    # Weekly buckets aligned to Monday..Sunday, clipped to [start_date, end_date]
    cursor = start_date
    while cursor <= end_date:
        week_end = cursor + timedelta(days=6 - cursor.weekday())
        bucket_end = min(week_end, end_date)
        buckets.append((cursor, bucket_end, f"{cursor.isoformat()}..{bucket_end.isoformat()}"))
        cursor = bucket_end + timedelta(days=1)
    return buckets


def get_workout_progress(
    db: Session,
    user_id: uuid.UUID,
    *,
    start_date: date,
    end_date: date,
    interval: AggregationInterval,
    tz: ZoneInfo,
    tz_name: str,
) -> WorkoutProgressResponse:
    """
    Aggregate completed workout metrics and continuous time series for a user.

    Volume definition:
        volume = sum(repetitions * weight) over completed sets (`is_completed = True`)
        with non-null external weight (`weight IS NOT NULL`).
    Only `completed` workouts are included; `active` and `cancelled` are excluded.
    """
    start_utc, end_exclusive_utc = local_date_range_to_utc_bounds(
        start_date, end_date, tz
    )

    sessions = db.execute(
        select(
            WorkoutSession.id,
            WorkoutSession.completed_at,
            WorkoutSession.duration_seconds,
        ).where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.status == "completed",
            WorkoutSession.completed_at >= start_utc,
            WorkoutSession.completed_at < end_exclusive_utc,
        )
    ).all()

    set_stats_rows = db.execute(
        select(
            WorkoutExercise.workout_session_id,
            func.count(WorkoutSet.id).label("completed_sets"),
            func.coalesce(
                func.sum(
                    case(
                        (
                            WorkoutSet.weight.is_not(None),
                            WorkoutSet.repetitions * WorkoutSet.weight,
                        ),
                        else_=0,
                    )
                ),
                0,
            ).label("volume"),
        )
        .join(WorkoutExercise, WorkoutSet.workout_exercise_id == WorkoutExercise.id)
        .join(WorkoutSession, WorkoutExercise.workout_session_id == WorkoutSession.id)
        .where(
            WorkoutSession.user_id == user_id,
            WorkoutSession.status == "completed",
            WorkoutSession.completed_at >= start_utc,
            WorkoutSession.completed_at < end_exclusive_utc,
            WorkoutSet.is_completed.is_(True),
        )
        .group_by(WorkoutExercise.workout_session_id)
    ).all()

    stats_by_session: dict[uuid.UUID, tuple[int, Decimal]] = {
        row.workout_session_id: (
            int(row.completed_sets or 0),
            Decimal(str(row.volume or 0)),
        )
        for row in set_stats_rows
    }

    daily_map: dict[date, dict[str, int | Decimal]] = {}
    total_workouts = 0
    total_volume = Decimal("0")
    total_completed_sets = 0
    total_duration_seconds = 0
    duration_count = 0

    for row in sessions:
        if row.completed_at is None:
            continue
        local_day = _ensure_utc(row.completed_at).astimezone(tz).date()
        completed_sets, volume = stats_by_session.get(row.id, (0, Decimal("0")))
        duration = int(row.duration_seconds) if row.duration_seconds is not None else 0

        total_workouts += 1
        total_volume += volume
        total_completed_sets += completed_sets
        if row.duration_seconds is not None:
            total_duration_seconds += duration
            duration_count += 1

        bucket = daily_map.setdefault(
            local_day,
            {"count": 0, "volume": Decimal("0"), "sets": 0, "duration": 0},
        )
        bucket["count"] = int(bucket["count"]) + 1
        bucket["volume"] = Decimal(bucket["volume"]) + volume
        bucket["sets"] = int(bucket["sets"]) + completed_sets
        bucket["duration"] = int(bucket["duration"]) + duration

    series: list[WorkoutProgressBucket] = []
    for period_start, period_end, label in _build_buckets(start_date, end_date, interval):
        b_count = 0
        b_volume = Decimal("0")
        b_sets = 0
        b_duration = 0
        cursor = period_start
        while cursor <= period_end:
            if cursor in daily_map:
                day_data = daily_map[cursor]
                b_count += int(day_data["count"])
                b_volume += Decimal(day_data["volume"])
                b_sets += int(day_data["sets"])
                b_duration += int(day_data["duration"])
            cursor += timedelta(days=1)

        series.append(
            WorkoutProgressBucket(
                period_start=period_start,
                period_end=period_end,
                label=label,
                workouts_count=b_count,
                total_volume_kg=_round_decimal(b_volume),
                completed_sets=b_sets,
                total_duration_seconds=b_duration,
            )
        )

    return WorkoutProgressResponse(
        start_date=start_date,
        end_date=end_date,
        interval=interval,
        timezone=tz_name,
        completed_workouts=total_workouts,
        total_volume_kg=_round_decimal(total_volume),
        completed_sets=total_completed_sets,
        total_duration_seconds=total_duration_seconds,
        avg_duration_seconds=(
            round(total_duration_seconds / duration_count)
            if duration_count > 0
            else None
        ),
        active_days=len(daily_map),
        series=series,
    )


def get_nutrition_progress(
    db: Session,
    user_id: uuid.UUID,
    *,
    start_date: date,
    end_date: date,
    interval: AggregationInterval,
) -> NutritionProgressResponse:
    """Aggregate persisted daily nutrition totals and target comparisons."""
    target_row = nutrition_service.get_nutrition_targets(db, user_id)
    targets = nutrition_service.to_nutrition_target_response(target_row)

    rows = db.execute(
        select(
            Meal.meal_date,
            func.coalesce(func.sum(MealEntry.calories), 0).label("calories"),
            func.coalesce(func.sum(MealEntry.protein), 0).label("protein"),
            func.coalesce(func.sum(MealEntry.carbohydrates), 0).label("carbohydrates"),
            func.coalesce(func.sum(MealEntry.fats), 0).label("fats"),
        )
        .join(Meal, MealEntry.meal_id == Meal.id)
        .where(
            Meal.user_id == user_id,
            Meal.meal_date >= start_date,
            Meal.meal_date <= end_date,
        )
        .group_by(Meal.meal_date)
    ).all()

    daily_map: dict[date, tuple[Decimal, Decimal, Decimal, Decimal]] = {
        row.meal_date: (
            _round_decimal(Decimal(str(row.calories or 0))),
            _round_decimal(Decimal(str(row.protein or 0))),
            _round_decimal(Decimal(str(row.carbohydrates or 0))),
            _round_decimal(Decimal(str(row.fats or 0))),
        )
        for row in rows
    }

    logged_days = len(daily_map)
    sum_cal = sum((v[0] for v in daily_map.values()), Decimal("0"))
    sum_pro = sum((v[1] for v in daily_map.values()), Decimal("0"))
    sum_carb = sum((v[2] for v in daily_map.values()), Decimal("0"))
    sum_fat = sum((v[3] for v in daily_map.values()), Decimal("0"))

    days_within_cal: int | None = None
    if targets.daily_calories is not None:
        days_within_cal = sum(
            1 for v in daily_map.values() if v[0] <= targets.daily_calories
        )

    days_meeting_pro: int | None = None
    if targets.protein_target is not None:
        days_meeting_pro = sum(
            1 for v in daily_map.values() if v[1] >= targets.protein_target
        )

    series: list[NutritionProgressPoint] = []
    for period_start, period_end, label in _build_buckets(start_date, end_date, interval):
        p_cal = Decimal("0")
        p_pro = Decimal("0")
        p_carb = Decimal("0")
        p_fat = Decimal("0")
        cursor = period_start
        while cursor <= period_end:
            if cursor in daily_map:
                d_cal, d_pro, d_carb, d_fat = daily_map[cursor]
                p_cal += d_cal
                p_pro += d_pro
                p_carb += d_carb
                p_fat += d_fat
            cursor += timedelta(days=1)

        p_cal_r = _round_decimal(p_cal)
        p_pro_r = _round_decimal(p_pro)
        within_cal = (
            (p_cal_r <= targets.daily_calories)
            if (interval == "day" and targets.daily_calories is not None and period_start in daily_map)
            else None
        )
        meeting_pro = (
            (p_pro_r >= targets.protein_target)
            if (interval == "day" and targets.protein_target is not None and period_start in daily_map)
            else None
        )

        series.append(
            NutritionProgressPoint(
                period_start=period_start,
                period_end=period_end,
                label=label,
                calories=p_cal_r,
                protein=p_pro_r,
                carbohydrates=_round_decimal(p_carb),
                fats=_round_decimal(p_fat),
                within_calorie_target=within_cal,
                meeting_protein_target=meeting_pro,
            )
        )

    return NutritionProgressResponse(
        start_date=start_date,
        end_date=end_date,
        interval=interval,
        logged_days=logged_days,
        avg_calories=(
            _round_decimal(sum_cal / Decimal(logged_days)) if logged_days > 0 else None
        ),
        avg_protein=(
            _round_decimal(sum_pro / Decimal(logged_days)) if logged_days > 0 else None
        ),
        avg_carbohydrates=(
            _round_decimal(sum_carb / Decimal(logged_days)) if logged_days > 0 else None
        ),
        avg_fats=(
            _round_decimal(sum_fat / Decimal(logged_days)) if logged_days > 0 else None
        ),
        days_within_calorie_target=days_within_cal,
        days_meeting_protein_target=days_meeting_pro,
        targets=targets,
        series=series,
    )


def get_progress_overview(
    db: Session,
    user_id: uuid.UUID,
    *,
    start_date: date,
    end_date: date,
    tz: ZoneInfo,
    tz_name: str,
) -> ProgressOverviewResponse:
    """Return a combined progress overview reusing XP, workout, and nutrition services."""
    xp_summary = xp_service.get_xp_summary(db, user_id)
    workout_progress = get_workout_progress(
        db,
        user_id,
        start_date=start_date,
        end_date=end_date,
        interval="day",
        tz=tz,
        tz_name=tz_name,
    )
    nutrition_progress = get_nutrition_progress(
        db,
        user_id,
        start_date=start_date,
        end_date=end_date,
        interval="day",
    )

    return ProgressOverviewResponse(
        start_date=start_date,
        end_date=end_date,
        timezone=tz_name,
        xp=xp_summary,
        workouts_completed=workout_progress.completed_workouts,
        total_volume_kg=workout_progress.total_volume_kg,
        active_training_days=workout_progress.active_days,
        nutrition_logged_days=nutrition_progress.logged_days,
        avg_daily_calories=nutrition_progress.avg_calories,
        avg_daily_protein=nutrition_progress.avg_protein,
    )
