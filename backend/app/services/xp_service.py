from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.nutrition import Meal
from app.models.workout import WorkoutSession
from app.models.xp import XPLedger
from app.schemas.xp import XPAwardResult, XPSummaryResponse

WORKOUT_XP_REWARD = 10
MEAL_CATEGORY_XP_REWARD = 2
DAILY_NUTRITION_XP_CAP = 8


def required_xp(level: int) -> int:
    """
    Return the cumulative XP required to reach integer level L (L >= 1).

    Formula:
        required_xp(L) = 100 * (L - 1) + 25 * (L - 1) * (L - 2) / 2
    """
    if level <= 1:
        return 0
    return 100 * (level - 1) + (25 * (level - 1) * (level - 2)) // 2


def calculate_progression(total_xp: int) -> XPSummaryResponse:
    """Calculate unbounded level progression metrics from total accumulated XP."""
    safe_total_xp = max(0, int(total_xp))

    level = 1
    while required_xp(level + 1) <= safe_total_xp:
        level += 1

    current_level_xp = required_xp(level)
    next_level_xp = required_xp(level + 1)
    xp_into_current_level = safe_total_xp - current_level_xp
    xp_remaining = next_level_xp - safe_total_xp
    level_span = next_level_xp - current_level_xp

    progress_percentage = (
        round((xp_into_current_level / level_span) * 100.0, 2)
        if level_span > 0
        else 0.0
    )
    if progress_percentage >= 100.0:
        progress_percentage = 99.99

    return XPSummaryResponse(
        total_xp=safe_total_xp,
        current_level=level,
        current_level_xp=current_level_xp,
        next_level_xp=next_level_xp,
        xp_into_current_level=xp_into_current_level,
        xp_remaining=xp_remaining,
        progress_percentage=progress_percentage,
    )


def _insert_ledger_entry_in_tx(
    db: Session,
    *,
    user_id: uuid.UUID,
    event_key: str,
    event_type: str,
    source_type: str,
    source_id: str | None,
    xp_amount: int,
    description: str,
    activity_at: datetime,
) -> XPAwardResult:
    """
    Attempt to insert an immutable XP ledger entry inside the caller's transaction.

    Uses a SAVEPOINT (`begin_nested`) so a duplicate `(user_id, event_key)`
    IntegrityError rolls back only the duplicate ledger attempt without aborting
    the outer workout/meal transaction, while all other errors propagate and
    roll back the entire transaction.
    """
    entry = XPLedger(
        user_id=user_id,
        event_key=event_key,
        event_type=event_type,
        source_type=source_type,
        source_id=source_id,
        xp_amount=xp_amount,
        description=description,
        activity_at=activity_at,
    )
    try:
        with db.begin_nested():
            db.add(entry)
            db.flush()
    except IntegrityError:
        existing_id = db.scalar(
            select(XPLedger.id).where(
                XPLedger.user_id == user_id,
                XPLedger.event_key == event_key,
            )
        )
        if existing_id is not None:
            return XPAwardResult(
                xp_awarded=False,
                xp_amount=0,
                xp_event_key=event_key,
            )
        raise

    return XPAwardResult(
        xp_awarded=True,
        xp_amount=xp_amount,
        xp_event_key=event_key,
    )


def award_workout_xp_in_tx(
    db: Session,
    *,
    user_id: uuid.UUID,
    workout: WorkoutSession,
) -> XPAwardResult:
    """Award 10 XP for a newly completed workout inside the active transaction."""
    title = workout.title.strip() or "Training Session"
    event_key = f"workout:{workout.id}"
    activity_at = workout.completed_at or workout.started_at
    return _insert_ledger_entry_in_tx(
        db,
        user_id=user_id,
        event_key=event_key,
        event_type="workout_completed",
        source_type="workout",
        source_id=str(workout.id),
        xp_amount=WORKOUT_XP_REWARD,
        description=f"Completed workout: {title}",
        activity_at=activity_at,
    )


def award_meal_xp_in_tx(
    db: Session,
    *,
    user_id: uuid.UUID,
    meal: Meal,
) -> XPAwardResult:
    """
    Award 2 XP for the first non-empty meal in a category on a date (max 8 XP/day).

    Must be called inside the caller's active transaction before commit.
    """
    date_str = meal.meal_date.isoformat()
    event_key = f"meal:{date_str}:{meal.category}"

    daily_meal_xp = (
        db.scalar(
            select(func.coalesce(func.sum(XPLedger.xp_amount), 0)).where(
                XPLedger.user_id == user_id,
                XPLedger.event_type == "meal_logged",
                XPLedger.event_key.like(f"meal:{date_str}:%"),
            )
        )
        or 0
    )
    if daily_meal_xp + MEAL_CATEGORY_XP_REWARD > DAILY_NUTRITION_XP_CAP:
        return XPAwardResult(
            xp_awarded=False,
            xp_amount=0,
            xp_event_key=event_key,
        )

    return _insert_ledger_entry_in_tx(
        db,
        user_id=user_id,
        event_key=event_key,
        event_type="meal_logged",
        source_type="meal",
        source_id=str(meal.id),
        xp_amount=MEAL_CATEGORY_XP_REWARD,
        description=f"Logged {meal.category} ({date_str})",
        activity_at=meal.logged_at,
    )


def get_xp_summary(db: Session, user_id: uuid.UUID) -> XPSummaryResponse:
    """Aggregate total XP from the user's immutable ledger and compute level progression."""
    total_xp = (
        db.scalar(
            select(func.coalesce(func.sum(XPLedger.xp_amount), 0)).where(
                XPLedger.user_id == user_id
            )
        )
        or 0
    )
    return calculate_progression(int(total_xp))


def list_xp_ledger(
    db: Session,
    user_id: uuid.UUID,
    *,
    limit: int,
    offset: int,
) -> tuple[list[XPLedger], int]:
    """Return paginated XP ledger entries for a user, newest-first with UUID tie-break."""
    stmt = select(XPLedger).where(XPLedger.user_id == user_id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(
            XPLedger.created_at.desc(),
            XPLedger.activity_at.desc(),
            XPLedger.id.desc(),
        )
        .offset(offset)
        .limit(limit)
    ).all()
    return list(rows), total
