from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.xp import (
    XPLedgerEventResponse,
    XPLedgerListResponse,
    XPSummaryResponse,
)
from app.services import xp_service

router = APIRouter(prefix="/xp", tags=["xp"])


@router.get(
    "/summary",
    response_model=XPSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Get user's XP and level progression summary",
)
def get_xp_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> XPSummaryResponse:
    try:
        return xp_service.get_xp_summary(db, current_user.id)
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc


@router.get(
    "/ledger",
    response_model=XPLedgerListResponse,
    status_code=status.HTTP_200_OK,
    summary="List user's immutable XP ledger events",
)
def list_xp_ledger(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> XPLedgerListResponse:
    try:
        rows, total = xp_service.list_xp_ledger(
            db,
            current_user.id,
            limit=limit,
            offset=offset,
        )
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    return XPLedgerListResponse(
        items=[XPLedgerEventResponse.model_validate(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )
