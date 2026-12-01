from collections.abc import Generator

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    """Shared SQLAlchemy 2.0 declarative base for future domain models."""


def create_db_engine(database_url: str) -> Engine:
    """Create a synchronous SQLAlchemy engine with connection liveness checks."""
    return create_engine(
        database_url,
        pool_pre_ping=True,
    )


engine: Engine = create_db_engine(get_settings().DATABASE_URL)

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
