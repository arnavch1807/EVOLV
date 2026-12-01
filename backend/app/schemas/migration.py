from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.exercise import MuscleGroup
from app.schemas.nutrition import FoodUnit, MealCategory
from app.schemas.xp import XPEventType


class LegacySetInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    set_number: int = Field(..., ge=1)
    repetitions: int = Field(..., ge=0, le=1000)
    weight_kg: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=7, decimal_places=2)
    is_completed: bool = False


class LegacyWorkoutExerciseInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    exercise_id: str | None = Field(default=None, max_length=64)
    name: str = Field(..., min_length=1, max_length=120)
    muscle_group: MuscleGroup
    is_bodyweight: bool = False
    sets: list[LegacySetInput] = Field(default_factory=list)


class LegacyWorkoutInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    title: str = Field(..., min_length=1, max_length=60)
    status: Literal["active", "completed", "cancelled"]
    started_at: datetime
    completed_at: datetime | None = None
    duration_seconds: int | None = Field(default=None, ge=0)
    exercises: list[LegacyWorkoutExerciseInput] = Field(default_factory=list)


class LegacyMealEntryInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    food_name: str = Field(..., min_length=1, max_length=80)
    quantity: Decimal = Field(..., gt=Decimal("0"), max_digits=9, decimal_places=2)
    quantity_unit: FoodUnit
    calories: Decimal = Field(..., ge=Decimal("0"), max_digits=8, decimal_places=2)
    protein: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    carbohydrates: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    fats: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    notes: str | None = Field(default=None, max_length=120)


class LegacyMealInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    category: MealCategory
    meal_date: date
    logged_at: datetime
    notes: str | None = Field(default=None, max_length=500)
    entries: list[LegacyMealEntryInput] = Field(default_factory=list)


class LegacyNutritionTargetInput(BaseModel):
    daily_calories: Decimal | None = Field(default=None, gt=Decimal("0"), max_digits=8, decimal_places=2)
    protein_target: Decimal | None = Field(default=None, gt=Decimal("0"), max_digits=7, decimal_places=2)
    carbohydrates_target: Decimal | None = Field(default=None, gt=Decimal("0"), max_digits=7, decimal_places=2)
    fats_target: Decimal | None = Field(default=None, gt=Decimal("0"), max_digits=7, decimal_places=2)


class LegacyXPEventInput(BaseModel):
    legacy_id: str = Field(..., min_length=1, max_length=128)
    event_type: XPEventType
    xp_amount: int = Field(..., ge=1)
    source_key: str = Field(..., min_length=1, max_length=128)
    description: str = Field(..., min_length=1, max_length=255)
    activity_at: datetime
    awarded_at: datetime


class LegacyMigrationImportRequest(BaseModel):
    migration_id: str = Field(..., min_length=8, max_length=128)
    format_version: Literal["legacy-v1"] = "legacy-v1"
    active_workout: LegacyWorkoutInput | None = None
    workout_history: list[LegacyWorkoutInput] = Field(default_factory=list)
    meals: list[LegacyMealInput] = Field(default_factory=list)
    nutrition_targets: LegacyNutritionTargetInput | None = None
    xp_events: list[LegacyXPEventInput] = Field(default_factory=list)


class SkippedMigrationItem(BaseModel):
    entity_type: Literal["active_workout", "workout", "meal", "nutrition_targets", "xp_event"]
    legacy_id: str
    reason: str
    status: Literal["skipped", "already_present", "conflict"]


class LegacyMigrationResultResponse(BaseModel):
    migration_id: str
    format_version: Literal["legacy-v1"] = "legacy-v1"
    status: Literal["completed"] = "completed"
    idempotent_replay: bool = False
    imported_workouts: int = 0
    imported_active_workout: bool = False
    imported_meals: int = 0
    imported_meal_entries: int = 0
    imported_targets: bool = False
    imported_xp_events: int = 0
    skipped_items: list[SkippedMigrationItem] = Field(default_factory=list)
    workout_id_map: dict[str, uuid.UUID] = Field(default_factory=dict)
    meal_id_map: dict[str, uuid.UUID] = Field(default_factory=dict)


class LegacyMigrationStatusResponse(BaseModel):
    migration_id: str | None = None
    completed: bool
    result: LegacyMigrationResultResponse | None = None
    backend_workout_count: int = 0
    backend_has_active_workout: bool = False
    backend_meal_count: int = 0
    backend_meal_entry_count: int = 0
    backend_has_targets: bool = False
    backend_xp_event_count: int = 0
    backend_total_xp: int = 0
