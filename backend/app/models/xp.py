from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.mixins import utc_now

if TYPE_CHECKING:
    from app.models.user import User


class XPLedger(Base):
    """
    Immutable append-only reward ledger.
    Independent of workout/meal deletion so earned XP history is preserved.
    """

    __tablename__ = "xp_ledger"
    __table_args__ = (
        CheckConstraint(
            "event_type IN ('workout_completed', 'meal_logged')",
            name="ck_xp_ledger_event_type",
        ),
        CheckConstraint(
            "source_type IN ('workout', 'meal')",
            name="ck_xp_ledger_source_type",
        ),
        CheckConstraint("xp_amount > 0", name="ck_xp_ledger_xp_amount_pos"),
        UniqueConstraint(
            "user_id",
            "event_key",
            name="uq_xp_ledger_user_event_key",
        ),
        Index("ix_xp_ledger_user_created_at", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    event_key: Mapped[str] = mapped_column(String(128), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    xp_amount: Mapped[int] = mapped_column(Integer, nullable=False)
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    activity_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )

    user: Mapped[User] = relationship(back_populates="xp_ledger_entries")
