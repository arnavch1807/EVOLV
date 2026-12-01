from __future__ import annotations

import uuid

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.models.auth import UserSession
from app.models.user import User
from app.services.auth import (
    ExpiredAccessTokenError,
    InvalidAccessTokenError,
    TokenRevokedError,
    decode_access_token,
    validate_access_token_claims_against_db,
)

_BEARER_SCHEME = HTTPBearer(auto_error=False)


def get_current_user_and_session(
    credentials: HTTPAuthorizationCredentials | None = Depends(_BEARER_SCHEME),
    x_dev_user_id: str | None = Header(
        default=None,
        alias="X-Dev-User-Id",
        description="Explicit user UUID for local development/testing when Bearer auth is omitted.",
    ),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> tuple[User, UserSession | None]:
    """
    Resolve the authenticated user and optional active session.

    - When a Bearer JWT is present, validate signature, issuer, audience, expiry,
      user active state, token_version, and session status in all environments.
    - In production, Bearer JWT is strictly required; X-Dev-User-Id is ignored.
    - In development/test, omitting Bearer falls back to explicit X-Dev-User-Id.
    """
    if credentials is not None:
        if credentials.scheme.lower() != "bearer" or not credentials.credentials:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid authentication scheme.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        try:
            claims = decode_access_token(credentials.credentials, settings=settings)
            return validate_access_token_claims_against_db(db, claims)
        except (InvalidAccessTokenError, ExpiredAccessTokenError, TokenRevokedError) as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=str(exc),
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc
        except SQLAlchemyError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Database is currently unavailable.",
            ) from exc

    if settings.APP_ENV == "production":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not x_dev_user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication credentials.",
            headers={"WWW-Authenticate": "Bearer"},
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

    return user, None


def get_current_user(
    principal: tuple[User, UserSession | None] = Depends(get_current_user_and_session),
) -> User:
    """Return the authenticated User object for all user-scoped endpoints."""
    return principal[0]


def get_current_session(
    principal: tuple[User, UserSession | None] = Depends(get_current_user_and_session),
) -> UserSession | None:
    """Return the authenticated UserSession when resolved via Bearer JWT."""
    return principal[1]
