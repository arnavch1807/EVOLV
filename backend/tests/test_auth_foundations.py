from __future__ import annotations

import uuid
from collections.abc import Generator
from datetime import timedelta

import jwt
import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.database import Base
from app.models.auth import UserSession
from app.models.mixins import utc_now
from app.models.user import User
from app.services.auth import (
    ExpiredAccessTokenError,
    InvalidAccessTokenError,
    RefreshReplayDetectedError,
    SessionExpiredError,
    SessionNotFoundError,
    SessionRevokedError,
    TokenRevokedError,
    create_access_token,
    create_session,
    decode_access_token,
    find_session_by_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    is_session_active,
    needs_rehash,
    normalize_email,
    revoke_all_user_sessions,
    revoke_session,
    rotate_refresh_session,
    touch_session_last_used,
    validate_access_token_claims_against_db,
    verify_password,
    verify_refresh_token_hash,
)


@pytest.fixture()
def db_session() -> Generator[Session, None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _record) -> None:
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    with TestingSession() as db:
        yield db
    Base.metadata.drop_all(engine)
    engine.dispose()


def _test_settings() -> Settings:
    return Settings(
        _env_file=None,
        APP_ENV="test",
        AUTH_JWT_SECRET="unit-test-jwt-secret-key-at-least-32-bytes",
    )


def test_password_hashing_verification_and_malformed_hashes() -> None:
    assert normalize_email("  Athlete.One@EVOLV.Fit ") == "athlete.one@evolv.fit"

    h1 = hash_password("StrongPass!234")
    h2 = hash_password("StrongPass!234")
    assert h1.startswith("$argon2id$")
    assert h1 != h2
    assert verify_password("StrongPass!234", h1) is True
    assert verify_password("WrongPass!234", h1) is False
    assert verify_password("StrongPass!234", None) is False
    assert verify_password("StrongPass!234", "not-an-argon2-hash") is False
    assert verify_password("", h1) is False
    assert needs_rehash(h1) is False
    assert needs_rehash("corrupt-hash") is True

    with pytest.raises(ValueError, match="empty"):
        hash_password("   ")


def test_access_token_creation_validation_and_rejection() -> None:
    cfg = _test_settings()
    user_id = uuid.uuid4()
    session_id = uuid.uuid4()

    token, expires_in = create_access_token(
        user_id=user_id,
        session_id=session_id,
        token_version=2,
        settings=cfg,
    )
    assert expires_in == 900
    claims = decode_access_token(token, settings=cfg)
    assert claims.sub == user_id
    assert claims.sid == session_id
    assert claims.token_version == 2

    # Expired token
    expired_token, _ = create_access_token(
        user_id=user_id,
        session_id=session_id,
        token_version=1,
        settings=cfg,
        expires_delta=timedelta(seconds=-5),
    )
    with pytest.raises(ExpiredAccessTokenError):
        decode_access_token(expired_token, settings=cfg)

    # Wrong signature
    other_cfg = Settings(
        _env_file=None,
        APP_ENV="test",
        AUTH_JWT_SECRET="different-jwt-secret-key-at-least-32-bytes",
    )
    with pytest.raises(InvalidAccessTokenError):
        decode_access_token(token, settings=other_cfg)

    # Wrong issuer / audience
    wrong_iss_cfg = Settings(
        _env_file=None,
        APP_ENV="test",
        AUTH_JWT_SECRET=cfg.jwt_signing_key,
        AUTH_JWT_ISSUER="other-issuer",
    )
    with pytest.raises(InvalidAccessTokenError):
        decode_access_token(token, settings=wrong_iss_cfg)

    # alg=none rejected
    unsigned = jwt.encode({"sub": str(user_id)}, key="", algorithm="none")
    with pytest.raises(InvalidAccessTokenError):
        decode_access_token(unsigned, settings=cfg)

    # Missing required claims rejected
    incomplete = jwt.encode(
        {
            "sub": str(user_id),
            "iss": cfg.AUTH_JWT_ISSUER,
            "aud": cfg.AUTH_JWT_AUDIENCE,
            "iat": 1_700_000_000,
            "exp": 9_999_999_999,
        },
        cfg.jwt_signing_key,
        algorithm=cfg.AUTH_JWT_ALGORITHM,
    )
    with pytest.raises(InvalidAccessTokenError):
        decode_access_token(incomplete, settings=cfg)


def test_refresh_token_generation_and_hashing() -> None:
    raw1, hash1 = generate_refresh_token()
    raw2, hash2 = generate_refresh_token()

    assert raw1 != raw2
    assert hash1 != hash2
    assert len(raw1) >= 43  # >=256 bits base64url
    assert len(hash1) == 64
    assert hash1 == hash_refresh_token(raw1)
    assert verify_refresh_token_hash(raw1, hash1) is True
    assert verify_refresh_token_hash(raw2, hash1) is False


def test_session_lifecycle_revocation_and_replay_detection(db_session: Session) -> None:
    cfg = _test_settings()
    user = User(display_name="Arnav", email="arnav@evolv.fit")
    other = User(display_name="Riya", email="riya@evolv.fit")
    db_session.add_all([user, other])
    db_session.commit()

    session1, raw1 = create_session(
        db_session,
        user_id=user.id,
        user_agent="Playwright-Test/1.0",
        settings=cfg,
    )
    assert session1.refresh_token_hash == hash_refresh_token(raw1)
    assert session1.refresh_token_hash != raw1
    assert is_session_active(session1) is True

    found = find_session_by_token(db_session, raw1)
    assert found is not None
    assert found.id == session1.id

    touch_session_last_used(db_session, session1)

    # JWT DB validation succeeds while active
    jwt_tok, _ = create_access_token(
        user_id=user.id,
        session_id=session1.id,
        token_version=user.token_version,
        settings=cfg,
    )
    claims = decode_access_token(jwt_tok, settings=cfg)
    db_user, db_sess = validate_access_token_claims_against_db(db_session, claims)
    assert db_user.id == user.id
    assert db_sess.id == session1.id

    # Rotate raw1 -> raw2
    session2, raw2 = rotate_refresh_session(db_session, raw_refresh_token=raw1, settings=cfg)
    assert session2.token_family_id == session1.token_family_id
    assert is_session_active(session2) is True
    db_session.refresh(session1)
    assert session1.replaced_by_session_id == session2.id
    assert is_session_active(session1) is False

    # Replay raw1 -> revokes entire family including session2
    with pytest.raises(RefreshReplayDetectedError):
        rotate_refresh_session(db_session, raw_refresh_token=raw1, settings=cfg)

    db_session.refresh(session2)
    assert session2.revoked_at is not None

    # Old access token tied to revoked session is rejected
    jwt_tok2, _ = create_access_token(
        user_id=user.id,
        session_id=session2.id,
        token_version=user.token_version,
        settings=cfg,
    )
    with pytest.raises(TokenRevokedError):
        validate_access_token_claims_against_db(
            db_session, decode_access_token(jwt_tok2, settings=cfg)
        )

    # Individual revocation & cross-user isolation
    session3, _raw3 = create_session(db_session, user_id=user.id, settings=cfg)
    with pytest.raises(SessionNotFoundError):
        revoke_session(db_session, user_id=other.id, session_id=session3.id)

    revoke_session(db_session, user_id=user.id, session_id=session3.id)
    assert session3.revoked_at is not None

    # Revoke all bumps token_version and invalidates active access tokens
    session4, _raw4 = create_session(db_session, user_id=user.id, settings=cfg)
    jwt_tok4, _ = create_access_token(
        user_id=user.id,
        session_id=session4.id,
        token_version=user.token_version,
        settings=cfg,
    )
    revoked_count = revoke_all_user_sessions(db_session, user_id=user.id)
    assert revoked_count == 1
    db_session.refresh(user)
    assert user.token_version == 2
    with pytest.raises(TokenRevokedError):
        validate_access_token_claims_against_db(
            db_session, decode_access_token(jwt_tok4, settings=cfg)
        )

    # Expired session raises SessionExpiredError on rotate
    expired_sess, expired_raw = create_session(
        db_session,
        user_id=user.id,
        settings=cfg,
        expires_delta=timedelta(seconds=-10),
    )
    assert is_session_active(expired_sess, now=utc_now()) is False
    with pytest.raises(SessionExpiredError):
        rotate_refresh_session(db_session, raw_refresh_token=expired_raw, settings=cfg)


def test_session_constraints_and_user_cascade_delete(db_session: Session) -> None:
    cfg = _test_settings()
    user = User(display_name="Cascade", email="cascade@evolv.fit")
    db_session.add(user)
    db_session.commit()

    sess, _raw = create_session(db_session, user_id=user.id, settings=cfg)
    dup = UserSession(
        user_id=user.id,
        token_family_id=uuid.uuid4(),
        refresh_token_hash=sess.refresh_token_hash,
        expires_at=utc_now() + timedelta(days=1),
    )
    db_session.add(dup)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    db_session.delete(user)
    db_session.commit()
    remaining = list(db_session.scalars(select(UserSession)).all())
    assert remaining == []


def test_user_email_constraints_and_inactive_user_token_rejection(
    db_session: Session,
) -> None:
    cfg = _test_settings()
    u_null_1 = User(display_name="Legacy 1", email=None)
    u_null_2 = User(display_name="Legacy 2", email=None)
    u_one = User(display_name="One", email="Arnav@EVOLV.Fit")
    db_session.add_all([u_null_1, u_null_2, u_one])
    db_session.commit()

    # Case-insensitive duplicate email rejected
    db_session.add(User(display_name="Dup", email="arnav@evolv.fit"))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Blank / whitespace-only email rejected
    db_session.add(User(display_name="Blank", email="   "))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Inactive user rejected by both JWT DB validation and refresh rotation
    sess, raw = create_session(db_session, user_id=u_one.id, settings=cfg)
    tok, _ = create_access_token(
        user_id=u_one.id,
        session_id=sess.id,
        token_version=u_one.token_version,
        settings=cfg,
    )
    claims = decode_access_token(tok, settings=cfg)
    u_one.is_active = False
    db_session.commit()

    with pytest.raises(TokenRevokedError):
        validate_access_token_claims_against_db(db_session, claims)

    with pytest.raises(SessionRevokedError):
        rotate_refresh_session(db_session, raw_refresh_token=raw, settings=cfg)

    # Expired session rejected by JWT DB validation even with valid JWT exp
    u_one.is_active = True
    db_session.commit()
    exp_sess, _ = create_session(
        db_session,
        user_id=u_one.id,
        settings=cfg,
        expires_delta=timedelta(seconds=-5),
    )
    exp_claims = decode_access_token(
        create_access_token(
            user_id=u_one.id,
            session_id=exp_sess.id,
            token_version=u_one.token_version,
            settings=cfg,
        )[0],
        settings=cfg,
    )
    with pytest.raises(TokenRevokedError):
        validate_access_token_claims_against_db(db_session, exp_claims)
