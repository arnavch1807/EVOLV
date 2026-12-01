from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from app.schemas.nutrition import MacroTotalsResponse, NutritionTargetResponse
from app.schemas.xp import XPEventType, XPSourceType, XPSummaryResponse


class RecentWorkoutSummary(BaseModel):
    """Most recent completed workout summary for the dashboard."""

    id: uuid.UUID
    title: str
    completed_at: datetime
    duration_seconds: int | None
    total_volume_kg: Decimal


class DashboardWorkoutOverview(BaseModel):
    """Completed-workout metrics for the current user."""

    total_completed_workouts: int = Field(..., ge=0)
    workouts_completed_today: int = Field(..., ge=0)
    workouts_completed_this_week: int = Field(..., ge=0)
    completed_today: bool
    total_training_duration_seconds: int = Field(..., ge=0)
    most_recent_workout: RecentWorkoutSummary | None = None


class NutritionTargetProgress(BaseModel):
    """Target completion percentages; null when the corresponding target is unconfigured."""

    calories_percent: float | None = None
    protein_percent: float | None = None
    carbohydrates_percent: float | None = None
    fats_percent: float | None = None


class DashboardNutritionOverview(BaseModel):
    """Today's persisted nutrition totals, configured targets, and target progress."""

    date: date
    totals: MacroTotalsResponse
    targets: NutritionTargetResponse
    target_progress: NutritionTargetProgress


class DashboardWorkoutTrendPoint(BaseModel):
    """Single daily point for the dashboard 7-day workout volume chart."""

    date: date
    workouts_count: int = Field(..., ge=0)
    total_volume_kg: Decimal
    total_duration_seconds: int = Field(..., ge=0)


class DashboardNutritionTrendPoint(BaseModel):
    """Single daily point for the dashboard 7-day nutrition intake chart."""

    date: date
    calories: Decimal
    protein: Decimal
    carbohydrates: Decimal
    fats: Decimal


class RecentActivityItem(BaseModel):
    """Single authoritative activity entry derived from the XP ledger."""

    id: uuid.UUID
    event_type: XPEventType
    source_type: XPSourceType
    source_id: str | None
    description: str
    xp_amount: int
    activity_at: datetime
    created_at: datetime


class DashboardSummaryResponse(BaseModel):
    """Consolidated dashboard payload for the authenticated user."""

    date: date
    timezone: str
    display_name: str
    xp: XPSummaryResponse
    workout_overview: DashboardWorkoutOverview
    nutrition_overview: DashboardNutritionOverview
    workout_trend: list[DashboardWorkoutTrendPoint]
    nutrition_trend: list[DashboardNutritionTrendPoint]
    recent_activity: list[RecentActivityItem]
