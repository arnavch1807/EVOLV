from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.migration import (
    LegacyMigrationImportRequest,
    LegacyMigrationResultResponse,
    LegacyMigrationStatusResponse,
)
from app.services import migration_service
from app.services.migration_service import MigrationConflictError

router = APIRouter(prefix="/migrations/legacy-v1", tags=["migrations"])


@router.post(
    "/import",
    response_model=LegacyMigrationResultResponse,
    status_code=status.HTTP_200_OK,
    summary="Atomically import legacy localStorage v1 user data",
)
def import_legacy_v1(
    payload: LegacyMigrationImportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> LegacyMigrationResultResponse:
    try:
        return migration_service.import_legacy_v1_data(
            db,
            current_user.id,
            payload,
        )
    except MigrationConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc


@router.get(
    "/status",
    response_model=LegacyMigrationStatusResponse,
    status_code=status.HTTP_200_OK,
    summary="Check legacy migration completion status and backend counts",
)
def get_legacy_v1_status(
    migration_id: str | None = Query(default=None, max_length=128),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> LegacyMigrationStatusResponse:
    try:
        return migration_service.get_legacy_migration_status(
            db,
            current_user.id,
            migration_id=migration_id,
        )
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc
