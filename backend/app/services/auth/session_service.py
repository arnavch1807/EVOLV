from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.models.auth import UserSession
from app.models.mixins import utc_now
from app.models.user import User
from app.services.auth.token_service import generate_refresh_token, hash_refresh_token


class SessionNotFoundError(LookupError):
    """Raised when a requested session or refresh token cannot be found."""


class SessionRevokedError(RuntimeError):
    """Raised when an operation targets a revoked session."""


class SessionExpiredError(SessionRevokedError):
    """Raised when a refresh session has expired."""


class RefreshReplayDetectedError(SessionRevokedError):
    """Raised when a previously rotated or revoked refresh token is replayed."""


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _truncate_user_agent(user_agent: str | None) -> str | None:
    if user_agent is None:
        return None
    cleaned = user_agent.strip()
    return cleaned[:255] if cleaned else None


def is_session_active(
    session: UserSession,
    *,
    now: datetime | None = None,
) -> bool:
    """Return True only when the session is unrevoked, unreplaced, and unexpired."""
    ref = now or utc_now()
    return (
        session.revoked_at is None
        and session.replaced_by_session_id is None
        and _ensure_utc(session.expires_at) > ref
    )


def create_session(
    db: Session,
    *,
    user_id: uuid.UUID,
    user_agent: str | None = None,
    settings: Settings | None = None,
    token_family_id: uuid.UUID | None = None,
    expires_delta: timedelta | None = None,
) -> tuple[UserSession, str]:
    """Create and persist a new refresh session, returning `(session, raw_refresh_token)`."""
    cfg = settings or get_settings()
    now = utc_now()
    ttl = expires_delta or timedelta(days=cfg.AUTH_REFRESH_TOKEN_EXPIRE_DAYS)
    raw_token, token_hash = generate_refresh_token()

    session = UserSession(
        user_id=user_id,
        token_family_id=token_family_id or uuid.uuid4(),
        refresh_token_hash=token_hash,
        user_agent=_truncate_user_agent(user_agent),
        expires_at=now + ttl,
        last_used_at=now,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session, raw_token


def find_session_by_token(db: Session, raw_token: str) -> UserSession | None:
    """Look up a persisted session by hashing the supplied raw refresh token."""
    token_hash = hash_refresh_token(raw_token)
    return db.scalar(
        select(UserSession).where(UserSession.refresh_token_hash == token_hash)
    )


def touch_session_last_used(db: Session, session: UserSession) -> UserSession:
    """Record the latest activity timestamp for an active session."""
    session.last_used_at = utc_now()
    db.commit()
    db.refresh(session)
    return session


def revoke_session(
    db: Session,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
) -> UserSession:
    """Revoke a single owned session idempotently."""
    session = db.scalar(
        select(UserSession).where(
            UserSession.id == session_id,
            UserSession.user_id == user_id,
        )
    )
    if session is None:
        raise SessionNotFoundError("User session was not found.")

    if session.revoked_at is None:
        session.revoked_at = utc_now()
        db.commit()
        db.refresh(session)
    return session


def revoke_all_user_sessions(
    db: Session,
    *,
    user_id: uuid.UUID,
    bump_token_version: bool = True,
    except_session_id: uuid.UUID | None = None,
) -> int:
    """
    Revoke all active sessions for a user and optionally bump `user.token_version`
    so outstanding access tokens are invalidated immediately.
    """
    now = utc_now()
    stmt = (
        update(UserSession)
        .where(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    if except_session_id is not None:
        stmt = stmt.where(UserSession.id != except_session_id)

    result = db.execute(stmt)
    if bump_token_version:
        user = db.get(User, user_id)
        if user is not None:
            user.token_version += 1
    db.commit()
    return int(result.rowcount or 0)


def rotate_refresh_session(
    db: Session,
    *,
    raw_refresh_token: str,
    user_agent: str | None = None,
    settings: Settings | None = None,
) -> tuple[UserSession, str]:
    """
    Atomically rotate a refresh token using PostgreSQL row-level locking (`FOR UPDATE`).

    If a previously rotated or revoked token is presented, the entire `token_family_id`
    is revoked and `RefreshReplayDetectedError` is raised.
    """
    cfg = settings or get_settings()
    now = utc_now()
    token_hash = hash_refresh_token(raw_refresh_token)

    stmt = (
        select(UserSession)
        .where(UserSession.refresh_token_hash == token_hash)
        .with_for_update()
    )
    current = db.scalar(stmt)
    if current is None:
        raise SessionNotFoundError("Refresh session was not found.")

    if current.revoked_at is not None or current.replaced_by_session_id is not None:
        db.execute(
            update(UserSession)
            .where(
                UserSession.token_family_id == current.token_family_id,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        db.commit()
        raise RefreshReplayDetectedError(
            "Refresh token reuse detected; session family revoked."
        )

    if _ensure_utc(current.expires_at) <= now:
        current.revoked_at = now
        db.commit()
        raise SessionExpiredError("Refresh session has expired.")

    user = db.get(User, current.user_id)
    if user is None or not user.is_active:
        current.revoked_at = now
        db.commit()
        raise SessionRevokedError("User account is inactive.")

    new_raw_token, new_hash = generate_refresh_token()
    ttl = timedelta(days=cfg.AUTH_REFRESH_TOKEN_EXPIRE_DAYS)
    new_session = UserSession(
        user_id=current.user_id,
        token_family_id=current.token_family_id,
        refresh_token_hash=new_hash,
        user_agent=_truncate_user_agent(user_agent) or current.user_agent,
        expires_at=now + ttl,
        last_used_at=now,
    )
    db.add(new_session)
    db.flush()

    current.revoked_at = now
    current.last_used_at = now
    current.replaced_by_session_id = new_session.id
    db.commit()
    db.refresh(new_session)
    return new_session, new_raw_token
