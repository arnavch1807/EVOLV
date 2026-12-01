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
from app.schemas.workout import (
    ActiveWorkoutResponse,
    WorkoutCreateRequest,
    WorkoutExerciseCreateRequest,
    WorkoutExerciseResponse,
    WorkoutHistoryResponse,
    WorkoutSessionDetailResponse,
    WorkoutSetCreateRequest,
    WorkoutSetResponse,
    WorkoutSetUpdateRequest,
)
from app.services import workout_service
from app.services.workout_service import (
    WorkoutConflictError,
    WorkoutNotFoundError,
    WorkoutValidationError,
)

router = APIRouter(prefix="/workouts", tags=["workouts"])

_T = TypeVar("_T")


def _execute_service(db: Session, action: Callable[[], _T]) -> _T:
    """Execute a workout service action and translate domain/DB errors into HTTP responses."""
    try:
        return action()
    except WorkoutNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except WorkoutConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except WorkoutValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc


@router.post(
    "",
    response_model=WorkoutSessionDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Start workout session",
)
def start_workout(
    payload: WorkoutCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSessionDetailResponse:
    workout = _execute_service(
        db,
        lambda: workout_service.start_workout(
            db,
            current_user.id,
            title=payload.title,
        ),
    )
    return workout_service.to_workout_detail(workout)


@router.get(
    "/active",
    response_model=ActiveWorkoutResponse,
    status_code=status.HTTP_200_OK,
    summary="Get active workout session",
)
def get_active_workout(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ActiveWorkoutResponse:
    workout = _execute_service(
        db,
        lambda: workout_service.get_active_workout(db, current_user.id),
    )
    return ActiveWorkoutResponse(
        active_workout=(
            workout_service.to_workout_detail(workout)
            if workout is not None
            else None
        )
    )


@router.get(
    "",
    response_model=WorkoutHistoryResponse,
    status_code=status.HTTP_200_OK,
    summary="List completed workout history",
)
def list_workout_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutHistoryResponse:
    if start_date is not None and end_date is not None and start_date > end_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="start_date cannot be after end_date.",
        )

    rows, total = _execute_service(
        db,
        lambda: workout_service.list_workout_history(
            db,
            current_user.id,
            limit=limit,
            offset=offset,
            start_date=start_date,
            end_date=end_date,
        ),
    )
    return WorkoutHistoryResponse(
        items=[workout_service.to_workout_summary(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{workout_id}",
    response_model=WorkoutSessionDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Get workout session details",
)
def get_workout_detail(
    workout_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSessionDetailResponse:
    workout = _execute_service(
        db,
        lambda: workout_service.get_workout_detail(db, current_user.id, workout_id),
    )
    return workout_service.to_workout_detail(workout)


@router.post(
    "/{workout_id}/exercises",
    response_model=WorkoutExerciseResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add exercise to active workout",
)
def add_exercise_to_workout(
    workout_id: uuid.UUID,
    payload: WorkoutExerciseCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutExerciseResponse:
    workout_exercise = _execute_service(
        db,
        lambda: workout_service.add_exercise_to_workout(
            db,
            current_user.id,
            workout_id,
            exercise_id=payload.exercise_id,
        ),
    )
    return WorkoutExerciseResponse(
        id=workout_exercise.id,
        exercise_id=workout_exercise.exercise_id,
        name=workout_exercise.exercise_name_snapshot,
        muscle_group=workout_exercise.muscle_group_snapshot,  # type: ignore[arg-type]
        is_bodyweight=workout_exercise.is_bodyweight_snapshot,
        position=workout_exercise.position,
        sets=[],
    )


@router.delete(
    "/{workout_id}/exercises/{workout_exercise_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove exercise from active workout",
)
def remove_exercise_from_workout(
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    _execute_service(
        db,
        lambda: workout_service.remove_exercise_from_workout(
            db,
            current_user.id,
            workout_id,
            workout_exercise_id,
        ),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{workout_id}/exercises/{workout_exercise_id}/sets",
    response_model=WorkoutSetResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add set to workout exercise",
)
def add_set_to_exercise(
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    payload: WorkoutSetCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSetResponse:
    workout_set = _execute_service(
        db,
        lambda: workout_service.add_set_to_exercise(
            db,
            current_user.id,
            workout_id,
            workout_exercise_id,
            repetitions=payload.repetitions,
            weight=payload.weight,
            is_completed=payload.is_completed,
        ),
    )
    return WorkoutSetResponse.model_validate(workout_set)


@router.patch(
    "/{workout_id}/exercises/{workout_exercise_id}/sets/{set_id}",
    response_model=WorkoutSetResponse,
    status_code=status.HTTP_200_OK,
    summary="Update workout set",
)
def update_set(
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    set_id: uuid.UUID,
    payload: WorkoutSetUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSetResponse:
    workout_set = _execute_service(
        db,
        lambda: workout_service.update_set(
            db,
            current_user.id,
            workout_id,
            workout_exercise_id,
            set_id,
            fields_set=set(payload.model_fields_set),
            repetitions=payload.repetitions,
            weight=payload.weight,
            is_completed=payload.is_completed,
        ),
    )
    return WorkoutSetResponse.model_validate(workout_set)


@router.delete(
    "/{workout_id}/exercises/{workout_exercise_id}/sets/{set_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete workout set",
)
def delete_set(
    workout_id: uuid.UUID,
    workout_exercise_id: uuid.UUID,
    set_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    _execute_service(
        db,
        lambda: workout_service.delete_set(
            db,
            current_user.id,
            workout_id,
            workout_exercise_id,
            set_id,
        ),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{workout_id}/complete",
    response_model=WorkoutSessionDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Complete active workout session",
)
def complete_workout(
    workout_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSessionDetailResponse:
    workout, xp_award = _execute_service(
        db,
        lambda: workout_service.complete_workout(db, current_user.id, workout_id),
    )
    return workout_service.to_workout_detail(workout, xp_award=xp_award)


@router.post(
    "/{workout_id}/cancel",
    response_model=WorkoutSessionDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Cancel active workout session",
)
def cancel_workout(
    workout_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkoutSessionDetailResponse:
    workout = _execute_service(
        db,
        lambda: workout_service.cancel_workout(db, current_user.id, workout_id),
    )
    return workout_service.to_workout_detail(workout)
