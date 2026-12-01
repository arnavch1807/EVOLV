from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.mixins import TimestampMixin, utc_now

if TYPE_CHECKING:
    from app.models.user import User


class Exercise(TimestampMixin, Base):
    """Reusable exercise catalogue entry with stable slug identifier."""

    __tablename__ = "exercises"
    __table_args__ = (
        CheckConstraint(
            "muscle_group IN ('Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Legs', 'Core')",
            name="ck_exercises_muscle_group",
        ),
        Index("ix_exercises_muscle_group_name", "muscle_group", "name"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    muscle_group: Mapped[str] = mapped_column(String(32), nullable=False)
    is_bodyweight: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )

    workout_exercises: Mapped[list[WorkoutExercise]] = relationship(
        back_populates="exercise",
    )


class WorkoutSession(TimestampMixin, Base):
    """Represents one workout training session (active, completed, or cancelled)."""

    __tablename__ = "workout_sessions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('active', 'completed', 'cancelled')",
            name="ck_workout_sessions_status",
        ),
        CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="ck_workout_sessions_duration_nonneg",
        ),
        CheckConstraint(
            "(status != 'completed') OR (completed_at IS NOT NULL AND duration_seconds IS NOT NULL)",
            name="ck_workout_sessions_completed_fields",
        ),
        Index(
            "ix_workout_sessions_user_status_completed",
            "user_id",
            "status",
            "completed_at",
        ),
        Index(
            "uq_workout_sessions_one_active_per_user",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
            sqlite_where=text("status = 'active'"),
        ),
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
    title: Mapped[str] = mapped_column(String(60), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="active",
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    duration_seconds: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
    )

    user: Mapped[User] = relationship(back_populates="workout_sessions")
    exercises: Mapped[list[WorkoutExercise]] = relationship(
        back_populates="workout_session",
        order_by="WorkoutExercise.position",
        cascade="all, delete-orphan",
    )


class WorkoutExercise(Base):
    """Connects a workout session to an exercise, preserving historical snapshots."""

    __tablename__ = "workout_exercises"
    __table_args__ = (
        CheckConstraint("position >= 0", name="ck_workout_exercises_position_nonneg"),
        Index(
            "ix_workout_exercises_session_position",
            "workout_session_id",
            "position",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    workout_session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workout_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    exercise_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("exercises.id", ondelete="SET NULL"),
        nullable=True,
    )
    exercise_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    muscle_group_snapshot: Mapped[str] = mapped_column(String(32), nullable=False)
    is_bodyweight_snapshot: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )

    workout_session: Mapped[WorkoutSession] = relationship(
        back_populates="exercises"
    )
    exercise: Mapped[Exercise | None] = relationship(
        back_populates="workout_exercises"
    )
    sets: Mapped[list[WorkoutSet]] = relationship(
        back_populates="workout_exercise",
        order_by="WorkoutSet.set_number",
        cascade="all, delete-orphan",
    )


class WorkoutSet(TimestampMixin, Base):
    """Stores an individual set (number, reps, optional weight, completion)."""

    __tablename__ = "workout_sets"
    __table_args__ = (
        CheckConstraint("set_number > 0", name="ck_workout_sets_set_number_pos"),
        CheckConstraint("repetitions >= 0", name="ck_workout_sets_reps_nonneg"),
        CheckConstraint(
            "weight IS NULL OR weight >= 0",
            name="ck_workout_sets_weight_nonneg",
        ),
        Index(
            "ix_workout_sets_exercise_set_number",
            "workout_exercise_id",
            "set_number",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    workout_exercise_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("workout_exercises.id", ondelete="CASCADE"),
        nullable=False,
    )
    set_number: Mapped[int] = mapped_column(Integer, nullable=False)
    repetitions: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    weight: Mapped[Decimal | None] = mapped_column(
        Numeric(7, 2),
        nullable=True,
    )
    is_completed: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )

    workout_exercise: Mapped[WorkoutExercise] = relationship(
        back_populates="sets"
    )
