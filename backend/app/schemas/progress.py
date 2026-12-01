from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.nutrition import NutritionTargetResponse
from app.schemas.xp import XPSummaryResponse

AggregationInterval = Literal["day", "week"]


class WorkoutProgressBucket(BaseModel):
    """Aggregated workout metrics for one day or week bucket."""

    period_start: date
    period_end: date
    label: str
    workouts_count: int = Field(..., ge=0)
    total_volume_kg: Decimal
    completed_sets: int = Field(..., ge=0)
    total_duration_seconds: int = Field(..., ge=0)


class WorkoutProgressResponse(BaseModel):
    """Workout analytics summary and zero-filled time series."""

    start_date: date
    end_date: date
    interval: AggregationInterval
    timezone: str
    completed_workouts: int = Field(..., ge=0)
    total_volume_kg: Decimal
    completed_sets: int = Field(..., ge=0)
    total_duration_seconds: int = Field(..., ge=0)
    avg_duration_seconds: int | None = None
    active_days: int = Field(..., ge=0)
    series: list[WorkoutProgressBucket]


class NutritionProgressPoint(BaseModel):
    """Aggregated nutrition intake for one day or week bucket."""

    period_start: date
    period_end: date
    label: str
    calories: Decimal
    protein: Decimal
    carbohydrates: Decimal
    fats: Decimal
    within_calorie_target: bool | None = None
    meeting_protein_target: bool | None = None


class NutritionProgressResponse(BaseModel):
    """Nutrition analytics summary, targets, and continuous time series."""

    start_date: date
    end_date: date
    interval: AggregationInterval
    logged_days: int = Field(..., ge=0)
    avg_calories: Decimal | None = None
    avg_protein: Decimal | None = None
    avg_carbohydrates: Decimal | None = None
    avg_fats: Decimal | None = None
    days_within_calorie_target: int | None = None
    days_meeting_protein_target: int | None = None
    targets: NutritionTargetResponse
    series: list[NutritionProgressPoint]


class ProgressOverviewResponse(BaseModel):
    """Combined progress overview reusing XP, workout, and nutrition analytics."""

    start_date: date
    end_date: date
    timezone: str
    xp: XPSummaryResponse
    workouts_completed: int = Field(..., ge=0)
    total_volume_kg: Decimal
    active_training_days: int = Field(..., ge=0)
    nutrition_logged_days: int = Field(..., ge=0)
    avg_daily_calories: Decimal | None = None
    avg_daily_protein: Decimal | None = None
