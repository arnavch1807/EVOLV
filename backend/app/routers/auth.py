from __future__ import annotations

import uuid
from urllib.parse import urlparse

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import get_db
from app.dependencies import get_current_user, get_current_user_and_session
from app.models.auth import UserSession
from app.models.user import User
from app.schemas.auth import (
    AuthTokenResponse,
    AuthUserResponse,
    LoginRequest,
    RegisterRequest,
    RevokeAllSessionsRequest,
    UserSessionResponse,
    UserSessionsListResponse,
)
from app.services.auth import (
    EmailAlreadyExistsError,
    InactiveAccountError,
    InvalidCredentialsError,
    RefreshReplayDetectedError,
    SessionExpiredError,
    SessionNotFoundError,
    SessionRevokedError,
    create_access_token,
    find_session_by_token,
    list_active_user_sessions,
    login_user,
    register_user,
    revoke_all_user_sessions,
    revoke_session,
    rotate_refresh_session,
)
from app.services.auth.rate_limiter import extract_client_ip, get_rate_limiter

router = APIRouter(prefix="/auth", tags=["auth"])

AUTH_COOKIE_PATH = "/api/v1/auth"


def _set_refresh_cookie(response: Response, raw_token: str, settings: Settings) -> None:
    response.set_cookie(
        key=settings.AUTH_COOKIE_NAME,
        value=raw_token,
        max_age=settings.AUTH_REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        path=AUTH_COOKIE_PATH,
        domain=settings.AUTH_COOKIE_DOMAIN,
        httponly=True,
        secure=settings.cookie_secure_flag,
        samesite=settings.AUTH_COOKIE_SAMESITE,
    )


def _clear_refresh_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.AUTH_COOKIE_NAME,
        path=AUTH_COOKIE_PATH,
        domain=settings.AUTH_COOKIE_DOMAIN,
        httponly=True,
        secure=settings.cookie_secure_flag,
        samesite=settings.AUTH_COOKIE_SAMESITE,
    )


def _parsed_allowed_origins(settings: Settings) -> set[tuple[str, str]]:
    allowed: set[tuple[str, str]] = set()
    for origin in settings.cors_origins_list:
        parsed = urlparse(origin)
        if parsed.scheme and parsed.netloc:
            allowed.add((parsed.scheme.lower(), parsed.netloc.lower()))
    return allowed


def _require_csrf_protection(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    """
    Enforce CSRF protection on cookie-authenticated state-changing endpoints:
    1. Require non-empty custom `X-Requested-With` header.
    2. When `Origin` or `Referer` is present, require exact `(scheme, netloc)` match
       against configured `CORS_ORIGINS` (no unsafe substring matching).
    """
    requested_with = request.headers.get("X-Requested-With", "").strip()
    if not requested_with:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing required CSRF protection header.",
        )

    origin_header = request.headers.get("Origin") or request.headers.get("Referer")
    if origin_header:
        parsed = urlparse(origin_header)
        candidate = (parsed.scheme.lower(), parsed.netloc.lower())
        if not parsed.scheme or not parsed.netloc or candidate not in _parsed_allowed_origins(settings):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Untrusted request origin.",
            )


@router.post(
    "/register",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user account",
)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    client_ip = extract_client_ip(request, settings)
    limiter = get_rate_limiter(settings)
    limiter.check(
        f"register:ip:{client_ip}",
        max_attempts=settings.AUTH_REGISTER_MAX_ATTEMPTS,
        window_seconds=settings.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )

    try:
        user, _session, access_token, raw_refresh, expires_in = register_user(
            db,
            display_name=payload.display_name,
            email=payload.email,
            password=payload.password,
            user_agent=request.headers.get("User-Agent"),
            settings=settings,
        )
    except EmailAlreadyExistsError as exc:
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

    _set_refresh_cookie(response, raw_refresh, settings)
    return AuthTokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=AuthUserResponse.model_validate(user),
    )


@router.post(
    "/login",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_200_OK,
    summary="Authenticate with email and password",
)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    client_ip = extract_client_ip(request, settings)
    limiter = get_rate_limiter(settings)
    limiter.check(
        f"login:ip:{client_ip}",
        max_attempts=settings.AUTH_LOGIN_MAX_ATTEMPTS,
        window_seconds=settings.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )
    limiter.check(
        f"login:email:{payload.email}",
        max_attempts=settings.AUTH_LOGIN_MAX_ATTEMPTS,
        window_seconds=settings.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )

    try:
        user, _session, access_token, raw_refresh, expires_in = login_user(
            db,
            email=payload.email,
            password=payload.password,
            user_agent=request.headers.get("User-Agent"),
            settings=settings,
        )
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except InactiveAccountError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    _set_refresh_cookie(response, raw_refresh, settings)
    return AuthTokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=AuthUserResponse.model_validate(user),
    )


@router.post(
    "/refresh",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_200_OK,
    summary="Rotate refresh cookie and issue a fresh access token",
    dependencies=[Depends(_require_csrf_protection)],
)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthTokenResponse:
    client_ip = extract_client_ip(request, settings)
    limiter = get_rate_limiter(settings)
    limiter.check(
        f"refresh:ip:{client_ip}",
        max_attempts=settings.AUTH_REFRESH_MAX_ATTEMPTS,
        window_seconds=settings.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    )

    raw_refresh = request.cookies.get(settings.AUTH_COOKIE_NAME)
    if not raw_refresh:
        _clear_refresh_cookie(response, settings)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token cookie is missing.",
        )

    try:
        new_session, new_raw_refresh = rotate_refresh_session(
            db,
            raw_refresh_token=raw_refresh,
            user_agent=request.headers.get("User-Agent"),
            settings=settings,
        )
        user = db.get(User, new_session.user_id)
        if user is None or not user.is_active:
            raise SessionRevokedError("User account is inactive.")
    except (
        SessionNotFoundError,
        SessionExpiredError,
        RefreshReplayDetectedError,
        SessionRevokedError,
    ) as exc:
        _clear_refresh_cookie(response, settings)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    access_token, expires_in = create_access_token(
        user_id=user.id,
        session_id=new_session.id,
        token_version=user.token_version,
        settings=settings,
    )
    _set_refresh_cookie(response, new_raw_refresh, settings)
    return AuthTokenResponse(
        access_token=access_token,
        expires_in=expires_in,
        user=AuthUserResponse.model_validate(user),
    )


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke current refresh session and clear cookie",
    dependencies=[Depends(_require_csrf_protection)],
)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    raw_refresh = request.cookies.get(settings.AUTH_COOKIE_NAME)
    if raw_refresh:
        try:
            session = find_session_by_token(db, raw_refresh)
            if session is not None and session.revoked_at is None:
                revoke_session(db, user_id=session.user_id, session_id=session.id)
        except SQLAlchemyError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Database is currently unavailable.",
            ) from exc

    clear_resp = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_refresh_cookie(clear_resp, settings)
    return clear_resp


@router.get(
    "/me",
    response_model=AuthUserResponse,
    status_code=status.HTTP_200_OK,
    summary="Get authenticated user profile",
)
def get_me(
    current_user: User = Depends(get_current_user),
) -> AuthUserResponse:
    return AuthUserResponse.model_validate(current_user)


@router.get(
    "/sessions",
    response_model=UserSessionsListResponse,
    status_code=status.HTTP_200_OK,
    summary="List active sessions for the authenticated user",
)
def list_sessions(
    principal: tuple[User, UserSession | None] = Depends(get_current_user_and_session),
    db: Session = Depends(get_db),
) -> UserSessionsListResponse:
    current_user, current_session = principal
    try:
        sessions = list_active_user_sessions(db, user_id=current_user.id)
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    current_id = current_session.id if current_session is not None else None
    return UserSessionsListResponse(
        items=[
            UserSessionResponse(
                id=sess.id,
                user_agent=sess.user_agent,
                created_at=sess.created_at,
                last_used_at=sess.last_used_at,
                expires_at=sess.expires_at,
                is_current=(sess.id == current_id),
            )
            for sess in sessions
        ]
    )


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke a single owned session",
)
def delete_session(
    session_id: uuid.UUID,
    principal: tuple[User, UserSession | None] = Depends(get_current_user_and_session),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    current_user, current_session = principal
    try:
        revoke_session(db, user_id=current_user.id, session_id=session_id)
    except SessionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    resp = Response(status_code=status.HTTP_204_NO_CONTENT)
    if current_session is not None and current_session.id == session_id:
        _clear_refresh_cookie(resp, settings)
    return resp


@router.post(
    "/sessions/revoke-all",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke all sessions for the authenticated user",
)
def revoke_all_sessions(
    payload: RevokeAllSessionsRequest = Body(default=RevokeAllSessionsRequest()),
    principal: tuple[User, UserSession | None] = Depends(get_current_user_and_session),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    current_user, current_session = principal
    keep_current = payload.keep_current and current_session is not None
    try:
        revoke_all_user_sessions(
            db,
            user_id=current_user.id,
            bump_token_version=not keep_current,
            except_session_id=current_session.id if keep_current and current_session else None,
        )
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    resp = Response(status_code=status.HTTP_204_NO_CONTENT)
    if not keep_current:
        _clear_refresh_cookie(resp, settings)
    return resp
