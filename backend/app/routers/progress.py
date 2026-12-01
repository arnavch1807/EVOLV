from __future__ import annotations

from collections.abc import Callable
from datetime import date
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.progress import (
    AggregationInterval,
    NutritionProgressResponse,
    ProgressOverviewResponse,
    StrengthProgressResponse,
    WorkoutProgressResponse,
)
from app.services import progress_service
from app.services.progress_service import (
    InvalidTimezoneError,
    ProgressValidationError,
)

router = APIRouter(prefix="/progress", tags=["progress"])

_T = TypeVar("_T")


def _execute_progress(db: Session, action: Callable[[], _T]) -> _T:
    try:
        return action()
    except InvalidTimezoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except ProgressValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc


@router.get(
    "/workouts",
    response_model=WorkoutProgressResponse,
    status_code=status.HTTP_200_OK,
    summary="Get workout progress analytics",
)
def get_workout_progress(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    interval: AggregationInterval = Query(default="day"),
    tz: str = Query(default="UTC", max_length=64),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutProgressResponse:
    def _run() -> WorkoutProgressResponse:
        zone = progress_service.parse_timezone(tz)
        resolved_start, resolved_end = progress_service.resolve_date_range(
            start_date, end_date, tz=zone
        )
        return progress_service.get_workout_progress(
            db,
            current_user.id,
            start_date=resolved_start,
            end_date=resolved_end,
            interval=interval,
            tz=zone,
            tz_name=tz,
        )

    return _execute_progress(db, _run)


@router.get(
    "/nutrition",
    response_model=NutritionProgressResponse,
    status_code=status.HTTP_200_OK,
    summary="Get nutrition progress analytics",
)
def get_nutrition_progress(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    interval: AggregationInterval = Query(default="day"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> NutritionProgressResponse:
    def _run() -> NutritionProgressResponse:
        utc_zone = progress_service.parse_timezone("UTC")
        resolved_start, resolved_end = progress_service.resolve_date_range(
            start_date, end_date, tz=utc_zone
        )
        return progress_service.get_nutrition_progress(
            db,
            current_user.id,
            start_date=resolved_start,
            end_date=resolved_end,
            interval=interval,
        )

    return _execute_progress(db, _run)


@router.get(
    "/overview",
    response_model=ProgressOverviewResponse,
    status_code=status.HTTP_200_OK,
    summary="Get combined progress overview",
)
def get_progress_overview(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    tz: str = Query(default="UTC", max_length=64),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ProgressOverviewResponse:
    def _run() -> ProgressOverviewResponse:
        zone = progress_service.parse_timezone(tz)
        resolved_start, resolved_end = progress_service.resolve_date_range(
            start_date, end_date, tz=zone
        )
        return progress_service.get_progress_overview(
            db,
            current_user.id,
            start_date=resolved_start,
            end_date=resolved_end,
            tz=zone,
            tz_name=tz,
        )

    return _execute_progress(db, _run)


@router.get(
    "/strength",
    response_model=StrengthProgressResponse,
    status_code=status.HTTP_200_OK,
    summary="Get per-exercise strength progression analytics",
)
def get_strength_progress(
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    exercise_id: str | None = Query(default=None, max_length=64),
    tz: str = Query(default="UTC", max_length=64),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> StrengthProgressResponse:
    def _run() -> StrengthProgressResponse:
        zone = progress_service.parse_timezone(tz)
        resolved_start, resolved_end = progress_service.resolve_date_range(
            start_date, end_date, tz=zone
        )
        return progress_service.get_strength_progress(
            db,
            current_user.id,
            start_date=resolved_start,
            end_date=resolved_end,
            exercise_id=exercise_id,
            tz=zone,
            tz_name=tz,
        )

    return _execute_progress(db, _run)
