from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MuscleGroup = Literal[
    "Chest",
    "Back",
    "Shoulders",
    "Biceps",
    "Triceps",
    "Legs",
    "Core",
]


class ExerciseCreateRequest(BaseModel):
    """Validated payload for adding a custom exercise to the catalogue."""

    name: str = Field(..., min_length=2, max_length=120, description="Display name of the exercise.")
    muscle_group: MuscleGroup = Field(..., description="Primary targeted muscle group.")
    is_bodyweight: bool = Field(
        default=False,
        description="Whether the exercise is performed using bodyweight rather than added load.",
    )

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Exercise name must be at least 2 characters.")
        return cleaned


class ExerciseResponse(BaseModel):
    """Public read-only representation of a catalogue exercise."""

    model_config = ConfigDict(from_attributes=True)

    id: str = Field(..., description="Stable exercise slug identifier.")
    name: str = Field(..., description="Display name of the exercise.")
    muscle_group: MuscleGroup = Field(..., description="Primary targeted muscle group.")
    is_bodyweight: bool = Field(
        ...,
        description="Whether the exercise is performed using bodyweight rather than added load.",
    )


class ExerciseListResponse(BaseModel):
    """Paginated response envelope for listing catalogue exercises."""

    items: list[ExerciseResponse]
    total: int = Field(..., ge=0, description="Total matching exercises across all pages.")
    limit: int = Field(..., ge=1, description="Maximum items returned in this page.")
    offset: int = Field(..., ge=0, description="Number of matching items skipped.")
