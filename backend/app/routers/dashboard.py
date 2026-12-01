from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.dashboard import DashboardSummaryResponse
from app.services import dashboard_service, progress_service
from app.services.progress_service import InvalidTimezoneError

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get(
    "/summary",
    response_model=DashboardSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Get consolidated dashboard summary",
)
def get_dashboard_summary(
    target_date: date | None = Query(
        default=None,
        alias="date",
        description="Local calendar date (YYYY-MM-DD). Defaults to today in `tz`.",
    ),
    tz: str = Query(
        default="UTC",
        max_length=64,
        description="IANA timezone identifier used to determine local day boundaries for workouts.",
    ),
    activity_limit: int = Query(
        default=10,
        ge=1,
        le=50,
        description="Maximum number of recent XP ledger activity items to return.",
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardSummaryResponse:
    try:
        zone = progress_service.parse_timezone(tz)
        return dashboard_service.get_dashboard_summary(
            db,
            current_user,
            target_date=target_date,
            tz=zone,
            tz_name=tz,
            activity_limit=activity_limit,
        )
    except InvalidTimezoneError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc
