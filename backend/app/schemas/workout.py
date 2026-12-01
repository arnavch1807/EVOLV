from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.exercise import MuscleGroup

WorkoutStatus = Literal["active", "completed", "cancelled"]


class WorkoutCreateRequest(BaseModel):
    """Request payload to start a new active workout session."""

    title: str = Field(
        default="Training Session",
        min_length=1,
        max_length=60,
        description="Display title for the workout session.",
    )

    @field_validator("title")
    @classmethod
    def _strip_and_validate_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Workout title cannot be blank.")
        return cleaned


class WorkoutExerciseCreateRequest(BaseModel):
    """Request payload to add a catalogue exercise to an active workout."""

    exercise_id: str = Field(
        ...,
        min_length=1,
        max_length=64,
        description="Slug identifier of the catalogue exercise to add.",
    )


class WorkoutSetCreateRequest(BaseModel):
    """Request payload to append a set to a workout exercise."""

    repetitions: int = Field(
        default=10,
        ge=0,
        le=1000,
        description="Number of repetitions for the set.",
    )
    weight: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        le=Decimal("99999.99"),
        description="External load in kg, or null for bodyweight sets.",
    )
    is_completed: bool = Field(
        default=False,
        description="Whether the set is already marked completed.",
    )


class WorkoutSetUpdateRequest(BaseModel):
    """Partial update payload for an existing workout set."""

    repetitions: int | None = Field(
        default=None,
        ge=0,
        le=1000,
        description="Updated repetition count.",
    )
    weight: Decimal | None = Field(
        default=None,
        ge=Decimal("0"),
        le=Decimal("99999.99"),
        description="Updated external load in kg, or null for bodyweight.",
    )
    is_completed: bool | None = Field(
        default=None,
        description="Updated completion flag.",
    )

    @field_validator("repetitions", "is_completed")
    @classmethod
    def _reject_explicit_null_for_required_fields(cls, value: object) -> object:
        if value is None:
            raise ValueError("Field cannot be null when provided.")
        return value


class WorkoutSetResponse(BaseModel):
    """Public representation of a single workout set."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    set_number: int
    repetitions: int
    weight: Decimal | None
    is_completed: bool


class WorkoutExerciseResponse(BaseModel):
    """Public representation of an exercise instance inside a workout session."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    exercise_id: str | None
    name: str
    muscle_group: MuscleGroup
    is_bodyweight: bool
    position: int
    sets: list[WorkoutSetResponse]


class WorkoutSessionSummaryResponse(BaseModel):
    """Summary representation of a workout session for history listings."""

    id: uuid.UUID
    title: str
    status: WorkoutStatus
    started_at: datetime
    completed_at: datetime | None
    duration_seconds: int | None
    exercise_count: int
    total_sets: int
    completed_sets: int
    total_volume_kg: float


class WorkoutSessionDetailResponse(WorkoutSessionSummaryResponse):
    """Full workout session representation including ordered exercises and sets."""

    exercises: list[WorkoutExerciseResponse]
    xp_awarded: bool = False
    xp_amount: int = 0
    xp_event_key: str | None = None


class ActiveWorkoutResponse(BaseModel):
    """Response envelope for retrieving the current active workout (or null)."""

    active_workout: WorkoutSessionDetailResponse | None


class WorkoutHistoryResponse(BaseModel):
    """Paginated response envelope for completed workout history."""

    items: list[WorkoutSessionSummaryResponse]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1)
    offset: int = Field(..., ge=0)
