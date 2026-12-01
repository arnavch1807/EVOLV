from __future__ import annotations

import uuid

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models.user import User


def get_current_user(
    x_dev_user_id: str | None = Header(
        default=None,
        alias="X-Dev-User-Id",
        description="Explicit user UUID for local development until authentication is implemented.",
    ),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    """
    Resolve the active user explicitly without exposing a shared default user.

    - In production, authentication is not yet configured and requests are rejected.
    - In development/test, callers (or test overrides) must supply an explicit user UUID
      via `X-Dev-User-Id`, ensuring requests are never silently bound to an arbitrary user.
    """
    if settings.APP_ENV == "production":
        raise HTTPException(
            status_code=status.HTTP_501_NOT_IMPLEMENTED,
            detail="Authentication is not configured for production.",
        )

    if not x_dev_user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Dev-User-Id header for development mode.",
        )

    try:
        user_uuid = uuid.UUID(x_dev_user_id)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid X-Dev-User-Id UUID format.",
        ) from exc

    try:
        user = db.get(User, user_uuid)
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Development user was not found.",
        )

    return user
