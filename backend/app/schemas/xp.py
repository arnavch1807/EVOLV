from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

XPEventType = Literal["workout_completed", "meal_logged"]
XPSourceType = Literal["workout", "meal"]


class XPAwardResult(BaseModel):
    """Result of an XP reward attempt attached to workout/meal responses."""

    xp_awarded: bool = False
    xp_amount: int = 0
    xp_event_key: str | None = None


class XPSummaryResponse(BaseModel):
    """User's authoritative level and XP progression summary."""

    total_xp: int = Field(..., ge=0)
    current_level: int = Field(..., ge=1)
    current_level_xp: int = Field(..., ge=0)
    next_level_xp: int = Field(..., ge=0)
    xp_into_current_level: int = Field(..., ge=0)
    xp_remaining: int = Field(..., ge=0)
    progress_percentage: float = Field(..., ge=0.0, lt=100.0)


class XPLedgerEventResponse(BaseModel):
    """Public representation of an immutable XP ledger entry."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    event_type: XPEventType
    source_type: XPSourceType
    source_id: str | None
    event_key: str
    xp_amount: int
    description: str
    activity_at: datetime
    created_at: datetime


class XPLedgerListResponse(BaseModel):
    """Paginated response envelope for a user's XP ledger history."""

    items: list[XPLedgerEventResponse]
    total: int = Field(..., ge=0)
    limit: int = Field(..., ge=1)
    offset: int = Field(..., ge=0)
