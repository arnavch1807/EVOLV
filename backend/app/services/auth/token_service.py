from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from jwt import ExpiredSignatureError, InvalidTokenError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.models.auth import UserSession
from app.models.mixins import utc_now
from app.models.user import User


class InvalidAccessTokenError(ValueError):
    """Raised when an access token is malformed, untrusted, or has invalid claims."""


class ExpiredAccessTokenError(InvalidAccessTokenError):
    """Raised when an access token's expiration time has passed."""


class TokenRevokedError(InvalidAccessTokenError):
    """Raised when token version, user active state, or session revocation fails."""


@dataclass(frozen=True, slots=True)
class AccessTokenClaims:
    """Validated claims extracted from a signed EVOLV JWT access token."""

    sub: uuid.UUID
    sid: uuid.UUID
    token_version: int
    iat: datetime
    exp: datetime
    jti: str


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def generate_refresh_token() -> tuple[str, str]:
    """Generate a >=256-bit CSPRNG opaque refresh token and its SHA-256 hex digest."""
    raw_token = secrets.token_urlsafe(32)
    return raw_token, hash_refresh_token(raw_token)


def hash_refresh_token(raw_token: str) -> str:
    """Return the deterministic SHA-256 hex digest of a raw refresh token."""
    if not raw_token:
        raise ValueError("Refresh token must not be empty.")
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_refresh_token_hash(raw_token: str, expected_hash: str) -> bool:
    """Compare a raw refresh token against a stored SHA-256 hex digest in constant time."""
    if not raw_token or not expected_hash:
        return False
    actual_hash = hash_refresh_token(raw_token)
    return hmac.compare_digest(actual_hash, expected_hash)


def create_access_token(
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    token_version: int,
    settings: Settings | None = None,
    expires_delta: timedelta | None = None,
) -> tuple[str, int]:
    """Create a short-lived signed JWT access token and return `(token, expires_in_seconds)`."""
    cfg = settings or get_settings()
    now = utc_now()
    ttl = expires_delta or timedelta(minutes=cfg.AUTH_ACCESS_TOKEN_EXPIRE_MINUTES)
    exp = now + ttl
    payload = {
        "sub": str(user_id),
        "sid": str(session_id),
        "ver": token_version,
        "iss": cfg.AUTH_JWT_ISSUER,
        "aud": cfg.AUTH_JWT_AUDIENCE,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": secrets.token_hex(16),
    }
    encoded = jwt.encode(
        payload,
        cfg.jwt_signing_key,
        algorithm=cfg.AUTH_JWT_ALGORITHM,
    )
    return encoded, max(1, int(ttl.total_seconds()))


def decode_access_token(
    token: str,
    *,
    settings: Settings | None = None,
) -> AccessTokenClaims:
    """Validate signature, pinned algorithm, issuer, audience, and required claims."""
    if not token or not token.strip():
        raise InvalidAccessTokenError("Access token is missing.")
    cfg = settings or get_settings()
    try:
        payload = jwt.decode(
            token,
            cfg.jwt_signing_key,
            algorithms=[cfg.AUTH_JWT_ALGORITHM],
            issuer=cfg.AUTH_JWT_ISSUER,
            audience=cfg.AUTH_JWT_AUDIENCE,
            options={"require": ["sub", "sid", "ver", "iat", "exp", "jti", "iss", "aud"]},
        )
    except ExpiredSignatureError as exc:
        raise ExpiredAccessTokenError("Access token has expired.") from exc
    except InvalidTokenError as exc:
        raise InvalidAccessTokenError("Access token is invalid.") from exc

    try:
        sub = uuid.UUID(str(payload["sub"]))
        sid = uuid.UUID(str(payload["sid"]))
        ver = payload["ver"]
        if isinstance(ver, bool) or not isinstance(ver, int) or ver < 1:
            raise ValueError("Invalid token version")
        iat = datetime.fromtimestamp(int(payload["iat"]), tz=timezone.utc)
        exp = datetime.fromtimestamp(int(payload["exp"]), tz=timezone.utc)
        jti = str(payload["jti"])
        if not jti:
            raise ValueError("Missing jti")
    except (ValueError, TypeError, KeyError) as exc:
        raise InvalidAccessTokenError("Access token claims are malformed.") from exc

    return AccessTokenClaims(
        sub=sub,
        sid=sid,
        token_version=ver,
        iat=iat,
        exp=exp,
        jti=jti,
    )


def validate_access_token_claims_against_db(
    db: Session,
    claims: AccessTokenClaims,
) -> tuple[User, UserSession]:
    """
    Enforce server-side revocation rules beyond stateless JWT verification:

    - User must exist and be active (`is_active=True`).
    - Claimed `token_version` must match `user.token_version`.
    - Session (`claims.sid`) must exist, belong to `user.id`, remain unrevoked,
      and not be expired.
    """
    user = db.get(User, claims.sub)
    if user is None or not user.is_active:
        raise TokenRevokedError("Authenticated user is missing or inactive.")

    if claims.token_version != user.token_version:
        raise TokenRevokedError("Access token version has been invalidated.")

    session = db.get(UserSession, claims.sid)
    if (
        session is None
        or session.user_id != user.id
        or session.revoked_at is not None
        or session.replaced_by_session_id is not None
        or _ensure_utc(session.expires_at) <= utc_now()
    ):
        raise TokenRevokedError("Session has been revoked or expired.")

    return user, session
