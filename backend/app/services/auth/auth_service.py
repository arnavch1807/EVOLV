from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.models.auth import UserSession
from app.models.mixins import utc_now
from app.models.user import User
from app.services.auth.password_service import (
    hash_password,
    normalize_email,
    verify_password,
)
from app.services.auth.session_service import is_session_active
from app.services.auth.token_service import (
    create_access_token,
    generate_refresh_token,
)


class EmailAlreadyExistsError(RuntimeError):
    """Raised when registering an email address that already exists."""


class InvalidCredentialsError(RuntimeError):
    """Raised on login failure without disclosing whether the email exists."""


class InactiveAccountError(RuntimeError):
    """Raised when an inactive user attempts to authenticate."""


# Pre-computed Argon2id hash for constant-time dummy verification on unknown emails.
_DUMMY_PASSWORD_HASH = hash_password("evolv-constant-time-dummy-password-do-not-use")


def _truncate_user_agent(user_agent: str | None) -> str | None:
    if user_agent is None:
        return None
    cleaned = user_agent.strip()
    return cleaned[:255] if cleaned else None


def _issue_session_and_access_token(
    db: Session,
    *,
    user: User,
    user_agent: str | None,
    settings: Settings,
) -> tuple[UserSession, str, str, int]:
    now = utc_now()
    raw_refresh, refresh_hash = generate_refresh_token()
    session = UserSession(
        user_id=user.id,
        token_family_id=uuid.uuid4(),
        refresh_token_hash=refresh_hash,
        user_agent=_truncate_user_agent(user_agent),
        expires_at=now + timedelta(days=settings.AUTH_REFRESH_TOKEN_EXPIRE_DAYS),
        last_used_at=now,
    )
    user.last_login_at = now
    db.add(session)
    db.commit()
    db.refresh(user)
    db.refresh(session)

    access_token, expires_in = create_access_token(
        user_id=user.id,
        session_id=session.id,
        token_version=user.token_version,
        settings=settings,
    )
    return session, access_token, raw_refresh, expires_in


def register_user(
    db: Session,
    *,
    display_name: str,
    email: str,
    password: str,
    user_agent: str | None = None,
    settings: Settings | None = None,
) -> tuple[User, UserSession, str, str, int]:
    """
    Register a new local user atomically and issue initial access + refresh credentials.

    Email verification is deferred to a later milestone, so `is_email_verified` starts False.
    """
    cfg = settings or get_settings()
    norm_email = normalize_email(email)

    existing = db.scalar(
        select(User.id).where(func.lower(User.email) == norm_email)
    )
    if existing is not None:
        raise EmailAlreadyExistsError("An account with this email already exists.")

    user = User(
        display_name=display_name.strip(),
        email=norm_email,
        password_hash=hash_password(password),
        auth_provider="local",
        is_active=True,
        is_email_verified=False,
        token_version=1,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise EmailAlreadyExistsError("An account with this email already exists.") from exc

    session, access_token, raw_refresh, expires_in = _issue_session_and_access_token(
        db,
        user=user,
        user_agent=user_agent,
        settings=cfg,
    )
    return user, session, access_token, raw_refresh, expires_in


def login_user(
    db: Session,
    *,
    email: str,
    password: str,
    user_agent: str | None = None,
    settings: Settings | None = None,
) -> tuple[User, UserSession, str, str, int]:
    """Authenticate an existing local user with constant-time dummy verification."""
    cfg = settings or get_settings()
    norm_email = normalize_email(email)

    user = db.scalar(select(User).where(func.lower(User.email) == norm_email))
    if user is None or user.password_hash is None:
        verify_password(password, _DUMMY_PASSWORD_HASH)
        raise InvalidCredentialsError("Invalid email or password.")

    if not verify_password(password, user.password_hash):
        raise InvalidCredentialsError("Invalid email or password.")

    if not user.is_active:
        raise InactiveAccountError("This account is inactive.")

    session, access_token, raw_refresh, expires_in = _issue_session_and_access_token(
        db,
        user=user,
        user_agent=user_agent,
        settings=cfg,
    )
    return user, session, access_token, raw_refresh, expires_in


def list_active_user_sessions(
    db: Session,
    *,
    user_id: uuid.UUID,
) -> list[UserSession]:
    """Return active, non-expired sessions owned by `user_id`, newest first."""
    now = utc_now()
    rows = list(
        db.scalars(
            select(UserSession)
            .where(
                UserSession.user_id == user_id,
                UserSession.revoked_at.is_(None),
                UserSession.replaced_by_session_id.is_(None),
            )
            .order_by(UserSession.last_used_at.desc(), UserSession.created_at.desc())
        ).all()
    )
    return [row for row in rows if is_session_active(row, now=now)]
