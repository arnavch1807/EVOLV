from collections.abc import Generator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import Settings, get_settings


class Base(DeclarativeBase):
    """Shared SQLAlchemy 2.0 declarative base for future domain models."""


def create_db_engine(
    database_url: str,
    settings: Settings | None = None,
) -> Engine:
    """Create a synchronous SQLAlchemy engine with liveness checks and pool bounds."""
    cfg = settings or get_settings()
    if database_url.startswith("sqlite"):
        return create_engine(database_url, pool_pre_ping=True)

    return create_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=cfg.DB_POOL_SIZE,
        max_overflow=cfg.DB_MAX_OVERFLOW,
        pool_recycle=cfg.DB_POOL_RECYCLE_SECONDS,
    )


_initial_settings = get_settings()
engine: Engine = create_db_engine(_initial_settings.DATABASE_URL, _initial_settings)

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
)


def get_db() -> Generator[Session, None, None]:
    """Yield a synchronous database session and ensure it closes after request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
