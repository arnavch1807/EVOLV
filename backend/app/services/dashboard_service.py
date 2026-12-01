from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.user import User
from app.models.workout import WorkoutExercise, WorkoutSession, WorkoutSet
from app.schemas.dashboard import (
    DashboardNutritionOverview,
    DashboardNutritionTrendPoint,
    DashboardSummaryResponse,
    DashboardWorkoutOverview,
    DashboardWorkoutTrendPoint,
    NutritionTargetProgress,
    RecentActivityItem,
    RecentWorkoutSummary,
)
from app.schemas.nutrition import MacroTotalsResponse
from app.services import progress_service, xp_service


def _calc_target_percent(consumed: Decimal, target: Decimal | None) -> float | None:
    if target is None or target <= Decimal("0"):
        return None
    return round(float((consumed / target) * Decimal("100")), 1)


def get_dashboard_summary(
    db: Session,
    user: User,
    *,
    target_date: date | None,
    tz: ZoneInfo,
    tz_name: str,
    activity_limit: int,
) -> DashboardSummaryResponse:
    """Build the consolidated dashboard summary from persisted workouts, nutrition, and XP."""
    resolved_date = target_date or datetime.now(tz).date()
    trend_start = resolved_date - timedelta(days=6)
    week_start = resolved_date - timedelta(days=resolved_date.weekday())

    # 1. Authoritative XP summary + recent activity from XP ledger
    xp_summary = xp_service.get_xp_summary(db, user.id)
    ledger_rows, _total = xp_service.list_xp_ledger(
        db, user.id, limit=activity_limit, offset=0
    )
    recent_activity = [
        RecentActivityItem(
            id=row.id,
            event_type=row.event_type,  # type: ignore[arg-type]
            source_type=row.source_type,  # type: ignore[arg-type]
            source_id=row.source_id,
            description=row.description,
            xp_amount=row.xp_amount,
            activity_at=row.activity_at,
            created_at=row.created_at,
        )
        for row in ledger_rows
    ]

    # 2. Lifetime completed workout totals & most recent completed workout
    lifetime_row = db.execute(
        select(
            func.count(WorkoutSession.id).label("total_count"),
            func.coalesce(func.sum(WorkoutSession.duration_seconds), 0).label(
                "total_duration"
            ),
        ).where(
            WorkoutSession.user_id == user.id,
            WorkoutSession.status == "completed",
        )
    ).one()

    latest_workout_row = db.execute(
        select(
            WorkoutSession.id,
            WorkoutSession.title,
            WorkoutSession.completed_at,
            WorkoutSession.duration_seconds,
        )
        .where(
            WorkoutSession.user_id == user.id,
            WorkoutSession.status == "completed",
        )
        .order_by(
            WorkoutSession.completed_at.desc(),
            WorkoutSession.created_at.desc(),
            WorkoutSession.id.desc(),
        )
        .limit(1)
    ).first()

    most_recent_workout: RecentWorkoutSummary | None = None
    if latest_workout_row is not None and latest_workout_row.completed_at is not None:
        latest_volume_raw = (
            db.scalar(
                select(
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
                    )
                )
                .join(
                    WorkoutExercise,
                    WorkoutSet.workout_exercise_id == WorkoutExercise.id,
                )
                .where(
                    WorkoutExercise.workout_session_id == latest_workout_row.id,
                    WorkoutSet.is_completed.is_(True),
                )
            )
            or 0
        )
        most_recent_workout = RecentWorkoutSummary(
            id=latest_workout_row.id,
            title=latest_workout_row.title,
            completed_at=latest_workout_row.completed_at,
            duration_seconds=latest_workout_row.duration_seconds,
            total_volume_kg=Decimal(str(latest_volume_raw)).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            ),
        )

    # 3. 7-day workout trend (plus current-week & today counts)
    workout_7d = progress_service.get_workout_progress(
        db,
        user.id,
        start_date=trend_start,
        end_date=resolved_date,
        interval="day",
        tz=tz,
        tz_name=tz_name,
    )
    workout_trend = [
        DashboardWorkoutTrendPoint(
            date=bucket.period_start,
            workouts_count=bucket.workouts_count,
            total_volume_kg=bucket.total_volume_kg,
            total_duration_seconds=bucket.total_duration_seconds,
        )
        for bucket in workout_7d.series
    ]
    workouts_today = workout_trend[-1].workouts_count if workout_trend else 0

    # If week_start is within the 7-day window, compute directly; otherwise query week range.
    if week_start >= trend_start:
        workouts_this_week = sum(
            point.workouts_count
            for point in workout_trend
            if point.date >= week_start
        )
    else:
        week_progress = progress_service.get_workout_progress(
            db,
            user.id,
            start_date=week_start,
            end_date=resolved_date,
            interval="day",
            tz=tz,
            tz_name=tz_name,
        )
        workouts_this_week = week_progress.completed_workouts

    # 4. 7-day nutrition trend + today's nutrition overview
    nutrition_7d = progress_service.get_nutrition_progress(
        db,
        user.id,
        start_date=trend_start,
        end_date=resolved_date,
        interval="day",
    )
    nutrition_trend = [
        DashboardNutritionTrendPoint(
            date=point.period_start,
            calories=point.calories,
            protein=point.protein,
            carbohydrates=point.carbohydrates,
            fats=point.fats,
        )
        for point in nutrition_7d.series
    ]
    today_nutrition = nutrition_trend[-1]
    today_totals = MacroTotalsResponse(
        calories=today_nutrition.calories,
        protein=today_nutrition.protein,
        carbohydrates=today_nutrition.carbohydrates,
        fats=today_nutrition.fats,
    )
    targets = nutrition_7d.targets
    target_progress = NutritionTargetProgress(
        calories_percent=_calc_target_percent(
            today_totals.calories, targets.daily_calories
        ),
        protein_percent=_calc_target_percent(
            today_totals.protein, targets.protein_target
        ),
        carbohydrates_percent=_calc_target_percent(
            today_totals.carbohydrates, targets.carbohydrates_target
        ),
        fats_percent=_calc_target_percent(today_totals.fats, targets.fats_target),
    )

    return DashboardSummaryResponse(
        date=resolved_date,
        timezone=tz_name,
        display_name=user.display_name,
        xp=xp_summary,
        workout_overview=DashboardWorkoutOverview(
            total_completed_workouts=int(lifetime_row.total_count or 0),
            workouts_completed_today=workouts_today,
            workouts_completed_this_week=workouts_this_week,
            completed_today=workouts_today > 0,
            total_training_duration_seconds=int(lifetime_row.total_duration or 0),
            most_recent_workout=most_recent_workout,
        ),
        nutrition_overview=DashboardNutritionOverview(
            date=resolved_date,
            totals=today_totals,
            targets=targets,
            target_progress=target_progress,
        ),
        workout_trend=workout_trend,
        nutrition_trend=nutrition_trend,
        recent_activity=recent_activity,
    )
