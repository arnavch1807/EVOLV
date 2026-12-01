from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MealCategory = Literal["Breakfast", "Lunch", "Dinner", "Snacks"]
FoodUnit = Literal["g", "ml", "serving", "piece"]


class MacroTotalsResponse(BaseModel):
    """Aggregated calorie and macronutrient totals computed from persisted entries."""

    calories: Decimal
    protein: Decimal
    carbohydrates: Decimal
    fats: Decimal


class MealEntryCreateRequest(BaseModel):
    """Request payload to log a food entry inside a meal."""

    food_name: str = Field(..., min_length=1, max_length=80)
    quantity: Decimal = Field(..., gt=Decimal("0"), max_digits=9, decimal_places=2)
    quantity_unit: FoodUnit
    calories: Decimal = Field(..., ge=Decimal("0"), max_digits=8, decimal_places=2)
    protein: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    carbohydrates: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    fats: Decimal = Field(..., ge=Decimal("0"), max_digits=7, decimal_places=2)
    notes: str | None = Field(default=None, max_length=120)

    @field_validator("food_name")
    @classmethod
    def _validate_food_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Food name cannot be blank.")
        return cleaned

    @field_validator("notes")
    @classmethod
    def _normalize_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MealEntryUpdateRequest(BaseModel):
    """Partial update payload for an existing food entry."""

    food_name: str | None = Field(default=None, min_length=1, max_length=80)
    quantity: Decimal | None = Field(
        default=None, gt=Decimal("0"), max_digits=9, decimal_places=2
    )
    quantity_unit: FoodUnit | None = Field(default=None)
    calories: Decimal | None = Field(
        default=None, ge=Decimal("0"), max_digits=8, decimal_places=2
    )
    protein: Decimal | None = Field(
        default=None, ge=Decimal("0"), max_digits=7, decimal_places=2
    )
    carbohydrates: Decimal | None = Field(
        default=None, ge=Decimal("0"), max_digits=7, decimal_places=2
    )
    fats: Decimal | None = Field(
        default=None, ge=Decimal("0"), max_digits=7, decimal_places=2
    )
    notes: str | None = Field(default=None, max_length=120)

    @field_validator(
        "food_name",
        "quantity",
        "quantity_unit",
        "calories",
        "protein",
        "carbohydrates",
        "fats",
    )
    @classmethod
    def _reject_null_for_required_fields(cls, value: object) -> object:
        if value is None:
            raise ValueError("Field cannot be null when provided.")
        return value

    @field_validator("food_name")
    @classmethod
    def _validate_food_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Food name cannot be blank.")
        return cleaned

    @field_validator("notes")
    @classmethod
    def _normalize_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MealEntryResponse(BaseModel):
    """Public representation of a persisted food entry."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    meal_id: uuid.UUID
    food_name: str
    quantity: Decimal
    quantity_unit: FoodUnit
    calories: Decimal
    protein: Decimal
    carbohydrates: Decimal
    fats: Decimal
    notes: str | None
    xp_awarded: bool = False
    xp_amount: int = 0
    xp_event_key: str | None = None


class MealCreateRequest(BaseModel):
    """Request payload to create a meal (optionally with initial food entries)."""

    category: MealCategory
    meal_date: date
    notes: str | None = Field(default=None, max_length=500)
    entries: list[MealEntryCreateRequest] = Field(default_factory=list, max_length=100)

    @field_validator("notes")
    @classmethod
    def _normalize_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MealUpdateRequest(BaseModel):
    """Partial update payload for meal metadata."""

    category: MealCategory | None = Field(default=None)
    meal_date: date | None = Field(default=None)
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("category", "meal_date")
    @classmethod
    def _reject_null_for_required_fields(cls, value: object) -> object:
        if value is None:
            raise ValueError("Field cannot be null when provided.")
        return value

    @field_validator("notes")
    @classmethod
    def _normalize_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MealResponse(BaseModel):
    """Public representation of a meal with its entries and computed meal totals."""

    id: uuid.UUID
    category: MealCategory
    meal_date: date
    logged_at: datetime
    notes: str | None
    entries: list[MealEntryResponse]
    totals: MacroTotalsResponse
    xp_awarded: bool = False
    xp_amount: int = 0
    xp_event_key: str | None = None


class DailyMealsResponse(BaseModel):
    """Response envelope for all meals and computed daily totals on a given date."""

    meal_date: date
    meals: list[MealResponse]
    daily_totals: MacroTotalsResponse


class NutritionTargetUpsertRequest(BaseModel):
    """Request payload to create or update the user's daily nutrition targets."""

    daily_calories: Decimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("20000"), max_digits=8, decimal_places=2
    )
    protein_target: Decimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("2000"), max_digits=7, decimal_places=2
    )
    carbohydrates_target: Decimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("3000"), max_digits=7, decimal_places=2
    )
    fats_target: Decimal | None = Field(
        default=None, gt=Decimal("0"), le=Decimal("1000"), max_digits=7, decimal_places=2
    )


class NutritionTargetResponse(BaseModel):
    """Public representation of the user's daily nutrition targets."""

    daily_calories: Decimal | None = None
    protein_target: Decimal | None = None
    carbohydrates_target: Decimal | None = None
    fats_target: Decimal | None = None
    has_targets: bool = False
