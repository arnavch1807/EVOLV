from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.mixins import TimestampMixin, utc_now

if TYPE_CHECKING:
    from app.models.user import User


class Meal(TimestampMixin, Base):
    """User's logged meal category for a specific local calendar date."""

    __tablename__ = "meals"
    __table_args__ = (
        CheckConstraint(
            "category IN ('Breakfast', 'Lunch', 'Dinner', 'Snacks')",
            name="ck_meals_category",
        ),
        UniqueConstraint(
            "user_id",
            "meal_date",
            "category",
            name="uq_meals_user_date_category",
        ),
        Index("ix_meals_user_meal_date", "user_id", "meal_date"),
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
    category: Mapped[str] = mapped_column(String(16), nullable=False)
    meal_date: Mapped[date] = mapped_column(Date, nullable=False)
    logged_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    user: Mapped[User] = relationship(back_populates="meals")
    entries: Mapped[list[MealEntry]] = relationship(
        back_populates="meal",
        cascade="all, delete-orphan",
    )


class MealEntry(TimestampMixin, Base):
    """Individual food entry inside a meal with exact logged nutritional totals."""

    __tablename__ = "meal_entries"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_meal_entries_quantity_pos"),
        CheckConstraint(
            "quantity_unit IN ('g', 'ml', 'serving', 'piece')",
            name="ck_meal_entries_unit",
        ),
        CheckConstraint("calories >= 0", name="ck_meal_entries_calories_nonneg"),
        CheckConstraint("protein >= 0", name="ck_meal_entries_protein_nonneg"),
        CheckConstraint(
            "carbohydrates >= 0",
            name="ck_meal_entries_carbs_nonneg",
        ),
        CheckConstraint("fats >= 0", name="ck_meal_entries_fats_nonneg"),
        Index("ix_meal_entries_meal_id", "meal_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    meal_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("meals.id", ondelete="CASCADE"),
        nullable=False,
    )
    food_name: Mapped[str] = mapped_column(String(80), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(9, 2), nullable=False)
    quantity_unit: Mapped[str] = mapped_column(String(16), nullable=False)
    calories: Mapped[Decimal] = mapped_column(Numeric(8, 2), nullable=False)
    protein: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    carbohydrates: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    fats: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(120), nullable=True)

    meal: Mapped[Meal] = relationship(back_populates="entries")


class NutritionTarget(TimestampMixin, Base):
    """User's optional daily calorie and macronutrient targets (1:1 with user)."""

    __tablename__ = "nutrition_targets"
    __table_args__ = (
        CheckConstraint(
            "daily_calories IS NULL OR daily_calories > 0",
            name="ck_nutrition_targets_calories_pos",
        ),
        CheckConstraint(
            "protein_target IS NULL OR protein_target > 0",
            name="ck_nutrition_targets_protein_pos",
        ),
        CheckConstraint(
            "carbohydrates_target IS NULL OR carbohydrates_target > 0",
            name="ck_nutrition_targets_carbs_pos",
        ),
        CheckConstraint(
            "fats_target IS NULL OR fats_target > 0",
            name="ck_nutrition_targets_fats_pos",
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
        unique=True,
    )
    daily_calories: Mapped[Decimal | None] = mapped_column(
        Numeric(8, 2),
        nullable=True,
    )
    protein_target: Mapped[Decimal | None] = mapped_column(
        Numeric(7, 2),
        nullable=True,
    )
    carbohydrates_target: Mapped[Decimal | None] = mapped_column(
        Numeric(7, 2),
        nullable=True,
    )
    fats_target: Mapped[Decimal | None] = mapped_column(
        Numeric(7, 2),
        nullable=True,
    )

    user: Mapped[User] = relationship(back_populates="nutrition_target")
