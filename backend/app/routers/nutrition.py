from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import date
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.nutrition import (
    DailyMealsResponse,
    MealCreateRequest,
    MealEntryCreateRequest,
    MealEntryResponse,
    MealEntryUpdateRequest,
    MealResponse,
    MealUpdateRequest,
    NutritionTargetResponse,
    NutritionTargetUpsertRequest,
)
from app.services import nutrition_service
from app.services.nutrition_service import (
    NutritionConflictError,
    NutritionNotFoundError,
)

router = APIRouter(prefix="/nutrition", tags=["nutrition"])

_T = TypeVar("_T")


def _execute_service(db: Session, action: Callable[[], _T]) -> _T:
    """Execute a nutrition service action and translate domain/DB errors into HTTP responses."""
    try:
        return action()
    except NutritionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except NutritionConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc


@router.post(
    "/meals",
    response_model=MealResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create or log a meal",
)
def create_meal(
    payload: MealCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MealResponse:
    meal, xp_award = _execute_service(
        db,
        lambda: nutrition_service.create_meal(
            db,
            current_user.id,
            category=payload.category,
            meal_date=payload.meal_date,
            notes=payload.notes,
            entries=payload.entries,
        ),
    )
    return nutrition_service.to_meal_response(meal, xp_award=xp_award)


@router.get(
    "/meals",
    response_model=DailyMealsResponse,
    status_code=status.HTTP_200_OK,
    summary="List meals and daily totals for a date",
)
def list_meals(
    meal_date: date | None = Query(
        default=None,
        description="Calendar date (YYYY-MM-DD). Defaults to today's date.",
    ),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DailyMealsResponse:
    target_date = meal_date or date.today()
    meals = _execute_service(
        db,
        lambda: nutrition_service.list_meals_for_date(
            db,
            current_user.id,
            meal_date=target_date,
        ),
    )
    return DailyMealsResponse(
        meal_date=target_date,
        meals=[nutrition_service.to_meal_response(meal) for meal in meals],
        daily_totals=nutrition_service.calculate_daily_totals_from_meals(meals),
    )


@router.get(
    "/meals/{meal_id}",
    response_model=MealResponse,
    status_code=status.HTTP_200_OK,
    summary="Get an individual meal",
)
def get_meal(
    meal_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MealResponse:
    meal = _execute_service(
        db,
        lambda: nutrition_service.get_meal(db, current_user.id, meal_id),
    )
    return nutrition_service.to_meal_response(meal)


@router.patch(
    "/meals/{meal_id}",
    response_model=MealResponse,
    status_code=status.HTTP_200_OK,
    summary="Update meal details",
)
def update_meal(
    meal_id: uuid.UUID,
    payload: MealUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MealResponse:
    meal = _execute_service(
        db,
        lambda: nutrition_service.update_meal(
            db,
            current_user.id,
            meal_id,
            fields_set=set(payload.model_fields_set),
            category=payload.category,
            meal_date=payload.meal_date,
            notes=payload.notes,
        ),
    )
    return nutrition_service.to_meal_response(meal)


@router.delete(
    "/meals/{meal_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a meal and its entries",
)
def delete_meal(
    meal_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    _execute_service(
        db,
        lambda: nutrition_service.delete_meal(db, current_user.id, meal_id),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/meals/{meal_id}/entries",
    response_model=MealEntryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a food entry to a meal",
)
def add_meal_entry(
    meal_id: uuid.UUID,
    payload: MealEntryCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MealEntryResponse:
    entry, xp_award = _execute_service(
        db,
        lambda: nutrition_service.add_meal_entry(
            db,
            current_user.id,
            meal_id,
            food_name=payload.food_name,
            quantity=payload.quantity,
            quantity_unit=payload.quantity_unit,
            calories=payload.calories,
            protein=payload.protein,
            carbohydrates=payload.carbohydrates,
            fats=payload.fats,
            notes=payload.notes,
        ),
    )
    base_entry = MealEntryResponse.model_validate(entry)
    return base_entry.model_copy(
        update={
            "xp_awarded": xp_award.xp_awarded,
            "xp_amount": xp_award.xp_amount,
            "xp_event_key": xp_award.xp_event_key,
        }
    )


@router.patch(
    "/meals/{meal_id}/entries/{entry_id}",
    response_model=MealEntryResponse,
    status_code=status.HTTP_200_OK,
    summary="Update a food entry",
)
def update_meal_entry(
    meal_id: uuid.UUID,
    entry_id: uuid.UUID,
    payload: MealEntryUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MealEntryResponse:
    entry = _execute_service(
        db,
        lambda: nutrition_service.update_meal_entry(
            db,
            current_user.id,
            meal_id,
            entry_id,
            fields_set=set(payload.model_fields_set),
            food_name=payload.food_name,
            quantity=payload.quantity,
            quantity_unit=payload.quantity_unit,
            calories=payload.calories,
            protein=payload.protein,
            carbohydrates=payload.carbohydrates,
            fats=payload.fats,
            notes=payload.notes,
        ),
    )
    return MealEntryResponse.model_validate(entry)


@router.delete(
    "/meals/{meal_id}/entries/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a food entry",
)
def delete_meal_entry(
    meal_id: uuid.UUID,
    entry_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    _execute_service(
        db,
        lambda: nutrition_service.delete_meal_entry(
            db,
            current_user.id,
            meal_id,
            entry_id,
        ),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/targets",
    response_model=NutritionTargetResponse,
    status_code=status.HTTP_200_OK,
    summary="Get daily nutrition targets",
)
def get_nutrition_targets(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> NutritionTargetResponse:
    target = _execute_service(
        db,
        lambda: nutrition_service.get_nutrition_targets(db, current_user.id),
    )
    return nutrition_service.to_nutrition_target_response(target)


@router.put(
    "/targets",
    response_model=NutritionTargetResponse,
    status_code=status.HTTP_200_OK,
    summary="Create or update daily nutrition targets",
)
def upsert_nutrition_targets(
    payload: NutritionTargetUpsertRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> NutritionTargetResponse:
    target = _execute_service(
        db,
        lambda: nutrition_service.upsert_nutrition_targets(
            db,
            current_user.id,
            daily_calories=payload.daily_calories,
            protein_target=payload.protein_target,
            carbohydrates_target=payload.carbohydrates_target,
            fats_target=payload.fats_target,
        ),
    )
    return nutrition_service.to_nutrition_target_response(target)
