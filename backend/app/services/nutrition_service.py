from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.mixins import utc_now
from app.models.nutrition import Meal, MealEntry, NutritionTarget
from app.schemas.nutrition import (
    MacroTotalsResponse,
    MealEntryCreateRequest,
    MealEntryResponse,
    MealResponse,
    NutritionTargetResponse,
)
from app.schemas.xp import XPAwardResult
from app.services.xp_service import award_meal_xp_in_tx

_MACRO_QUANTIZE = Decimal("0.1")
_CATEGORY_ORDER: dict[str, int] = {
    "Breakfast": 0,
    "Lunch": 1,
    "Dinner": 2,
    "Snacks": 3,
}


class NutritionNotFoundError(LookupError):
    """Raised when a meal or meal entry does not exist or is not owned by the user."""


class NutritionConflictError(RuntimeError):
    """Raised when a meal violates uniqueness (user, date, category) or DB conflict."""


def _round_macro(value: Decimal) -> Decimal:
    """Round a Decimal macro sum consistently to 1 decimal place using ROUND_HALF_UP."""
    return value.quantize(_MACRO_QUANTIZE, rounding=ROUND_HALF_UP)


def calculate_entries_totals(entries: Iterable[MealEntry]) -> MacroTotalsResponse:
    """Calculate rounded calorie and macro totals from persisted MealEntry rows."""
    calories = Decimal("0")
    protein = Decimal("0")
    carbohydrates = Decimal("0")
    fats = Decimal("0")

    for entry in entries:
        calories += entry.calories
        protein += entry.protein
        carbohydrates += entry.carbohydrates
        fats += entry.fats

    return MacroTotalsResponse(
        calories=_round_macro(calories),
        protein=_round_macro(protein),
        carbohydrates=_round_macro(carbohydrates),
        fats=_round_macro(fats),
    )


def calculate_daily_totals_from_meals(meals: Iterable[Meal]) -> MacroTotalsResponse:
    """Aggregate calorie and macro totals across all meals for a single day."""
    all_entries = [entry for meal in meals for entry in meal.entries]
    return calculate_entries_totals(all_entries)


def to_meal_response(
    meal: Meal,
    *,
    xp_award: XPAwardResult | None = None,
) -> MealResponse:
    """Convert an ORM Meal and its entries into a MealResponse with computed totals."""
    ordered_entries = sorted(
        meal.entries,
        key=lambda item: (item.created_at, item.id),
    )
    award = xp_award or XPAwardResult()
    return MealResponse(
        id=meal.id,
        category=meal.category,  # type: ignore[arg-type]
        meal_date=meal.meal_date,
        logged_at=meal.logged_at,
        notes=meal.notes,
        entries=[MealEntryResponse.model_validate(entry) for entry in ordered_entries],
        totals=calculate_entries_totals(ordered_entries),
        xp_awarded=award.xp_awarded,
        xp_amount=award.xp_amount,
        xp_event_key=award.xp_event_key,
    )


def to_nutrition_target_response(
    target: NutritionTarget | None,
) -> NutritionTargetResponse:
    """Convert an optional NutritionTarget ORM row into a stable response."""
    if target is None:
        return NutritionTargetResponse(has_targets=False)

    has_any = any(
        value is not None
        for value in (
            target.daily_calories,
            target.protein_target,
            target.carbohydrates_target,
            target.fats_target,
        )
    )
    return NutritionTargetResponse(
        daily_calories=target.daily_calories,
        protein_target=target.protein_target,
        carbohydrates_target=target.carbohydrates_target,
        fats_target=target.fats_target,
        has_targets=has_any,
    )


def _get_owned_meal(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    *,
    with_entries: bool = True,
) -> Meal:
    stmt = select(Meal).where(Meal.id == meal_id, Meal.user_id == user_id)
    if with_entries:
        stmt = stmt.options(selectinload(Meal.entries))
    meal = db.scalar(stmt)
    if meal is None:
        raise NutritionNotFoundError("Meal was not found.")
    return meal


def _get_owned_entry(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    entry_id: uuid.UUID,
) -> MealEntry:
    meal = _get_owned_meal(db, user_id, meal_id, with_entries=True)
    for entry in meal.entries:
        if entry.id == entry_id:
            return entry
    raise NutritionNotFoundError("Food entry was not found.")


def create_meal(
    db: Session,
    user_id: uuid.UUID,
    *,
    category: str,
    meal_date: date,
    notes: str | None,
    entries: list[MealEntryCreateRequest],
) -> tuple[Meal, XPAwardResult]:
    """Atomically create a meal, any initial food entries, and qualifying XP reward."""
    existing_id = db.scalar(
        select(Meal.id).where(
            Meal.user_id == user_id,
            Meal.meal_date == meal_date,
            Meal.category == category,
        )
    )
    if existing_id is not None:
        raise NutritionConflictError(
            f"A '{category}' meal already exists for {meal_date.isoformat()}."
        )

    meal = Meal(
        user_id=user_id,
        category=category,
        meal_date=meal_date,
        logged_at=utc_now(),
        notes=notes,
    )
    for item in entries:
        meal.entries.append(
            MealEntry(
                food_name=item.food_name,
                quantity=item.quantity,
                quantity_unit=item.quantity_unit,
                calories=item.calories,
                protein=item.protein,
                carbohydrates=item.carbohydrates,
                fats=item.fats,
                notes=item.notes,
            )
        )

    db.add(meal)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise NutritionConflictError(
            f"A '{category}' meal already exists for {meal_date.isoformat()}."
        ) from exc

    xp_award = (
        award_meal_xp_in_tx(db, user_id=user_id, meal=meal)
        if len(entries) > 0
        else XPAwardResult()
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise NutritionConflictError(
            f"A '{category}' meal already exists for {meal_date.isoformat()}."
        ) from exc

    return _get_owned_meal(db, user_id, meal.id, with_entries=True), xp_award


def list_meals_for_date(
    db: Session,
    user_id: uuid.UUID,
    *,
    meal_date: date,
) -> list[Meal]:
    """Return all meals (with entries) for a user on a specific date in category order."""
    stmt = (
        select(Meal)
        .where(Meal.user_id == user_id, Meal.meal_date == meal_date)
        .options(selectinload(Meal.entries))
    )
    meals = list(db.scalars(stmt).all())
    meals.sort(key=lambda m: (_CATEGORY_ORDER.get(m.category, 99), m.logged_at, m.id))
    return meals


def get_meal(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
) -> Meal:
    """Retrieve one owned meal with its entries."""
    return _get_owned_meal(db, user_id, meal_id, with_entries=True)


def update_meal(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    *,
    fields_set: set[str],
    category: str | None,
    meal_date: date | None,
    notes: str | None,
) -> Meal:
    """Partially update meal metadata while distinguishing omitted vs null fields."""
    meal = _get_owned_meal(db, user_id, meal_id, with_entries=True)

    if "category" in fields_set and category is not None:
        meal.category = category
    if "meal_date" in fields_set and meal_date is not None:
        meal.meal_date = meal_date
    if "notes" in fields_set:
        meal.notes = notes

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise NutritionConflictError(
            "Another meal already exists for that category and date."
        ) from exc

    return _get_owned_meal(db, user_id, meal.id, with_entries=True)


def delete_meal(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
) -> None:
    """Delete an owned meal and cascade-delete its entries."""
    meal = _get_owned_meal(db, user_id, meal_id, with_entries=False)
    db.delete(meal)
    db.commit()


def add_meal_entry(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    *,
    food_name: str,
    quantity: Decimal,
    quantity_unit: str,
    calories: Decimal,
    protein: Decimal,
    carbohydrates: Decimal,
    fats: Decimal,
    notes: str | None,
) -> tuple[MealEntry, XPAwardResult]:
    """Append a new food entry to an owned meal and award XP if it was previously empty."""
    meal = _get_owned_meal(db, user_id, meal_id, with_entries=True)
    was_empty = len(meal.entries) == 0

    entry = MealEntry(
        meal_id=meal.id,
        food_name=food_name,
        quantity=quantity,
        quantity_unit=quantity_unit,
        calories=calories,
        protein=protein,
        carbohydrates=carbohydrates,
        fats=fats,
        notes=notes,
    )
    db.add(entry)
    db.flush()

    xp_award = (
        award_meal_xp_in_tx(db, user_id=user_id, meal=meal)
        if was_empty
        else XPAwardResult()
    )
    db.commit()
    db.refresh(entry)
    return entry, xp_award


def update_meal_entry(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    entry_id: uuid.UUID,
    *,
    fields_set: set[str],
    food_name: str | None,
    quantity: Decimal | None,
    quantity_unit: str | None,
    calories: Decimal | None,
    protein: Decimal | None,
    carbohydrates: Decimal | None,
    fats: Decimal | None,
    notes: str | None,
) -> MealEntry:
    """Partially update an owned food entry while preserving omitted fields."""
    entry = _get_owned_entry(db, user_id, meal_id, entry_id)

    if "food_name" in fields_set and food_name is not None:
        entry.food_name = food_name
    if "quantity" in fields_set and quantity is not None:
        entry.quantity = quantity
    if "quantity_unit" in fields_set and quantity_unit is not None:
        entry.quantity_unit = quantity_unit
    if "calories" in fields_set and calories is not None:
        entry.calories = calories
    if "protein" in fields_set and protein is not None:
        entry.protein = protein
    if "carbohydrates" in fields_set and carbohydrates is not None:
        entry.carbohydrates = carbohydrates
    if "fats" in fields_set and fats is not None:
        entry.fats = fats
    if "notes" in fields_set:
        entry.notes = notes

    db.commit()
    db.refresh(entry)
    return entry


def delete_meal_entry(
    db: Session,
    user_id: uuid.UUID,
    meal_id: uuid.UUID,
    entry_id: uuid.UUID,
) -> None:
    """Delete a single owned food entry."""
    entry = _get_owned_entry(db, user_id, meal_id, entry_id)
    db.delete(entry)
    db.commit()


def get_nutrition_targets(
    db: Session,
    user_id: uuid.UUID,
) -> NutritionTarget | None:
    """Retrieve the user's daily nutrition targets if configured."""
    return db.scalar(
        select(NutritionTarget).where(NutritionTarget.user_id == user_id)
    )


def upsert_nutrition_targets(
    db: Session,
    user_id: uuid.UUID,
    *,
    daily_calories: Decimal | None,
    protein_target: Decimal | None,
    carbohydrates_target: Decimal | None,
    fats_target: Decimal | None,
) -> NutritionTarget:
    """Create or update the user's single NutritionTarget row safely."""
    target = get_nutrition_targets(db, user_id)
    if target is None:
        target = NutritionTarget(
            user_id=user_id,
            daily_calories=daily_calories,
            protein_target=protein_target,
            carbohydrates_target=carbohydrates_target,
            fats_target=fats_target,
        )
        db.add(target)
        try:
            db.commit()
        except IntegrityError:
            # Handle concurrent first-time creation by rolling back and updating the winner row.
            db.rollback()
            target = get_nutrition_targets(db, user_id)
            if target is None:
                raise
            target.daily_calories = daily_calories
            target.protein_target = protein_target
            target.carbohydrates_target = carbohydrates_target
            target.fats_target = fats_target
            db.commit()
    else:
        target.daily_calories = daily_calories
        target.protein_target = protein_target
        target.carbohydrates_target = carbohydrates_target
        target.fats_target = fats_target
        db.commit()

    db.refresh(target)
    return target
