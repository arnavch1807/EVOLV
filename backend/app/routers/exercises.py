from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.models.workout import Exercise
from app.schemas.exercise import (
    ExerciseCreateRequest,
    ExerciseListResponse,
    ExerciseResponse,
    MuscleGroup,
)

router = APIRouter(prefix="/exercises", tags=["exercises"])


def _build_custom_exercise_id(name: str, db: Session) -> str:
    """Generate a unique slug identifier (<= 64 chars) for a custom exercise."""
    base_slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "exercise"
    candidate = f"custom-{base_slug}"[:64].rstrip("-")
    if db.get(Exercise, candidate) is None:
        return candidate
    suffix = uuid.uuid4().hex[:6]
    return f"{candidate[:57].rstrip('-')}-{suffix}"


def _escape_like_pattern(value: str) -> str:
    """Escape SQL LIKE/ILIKE wildcard characters so user input is treated literally."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get(
    "",
    response_model=ExerciseListResponse,
    status_code=status.HTTP_200_OK,
    summary="List exercise catalogue",
    description="Return the read-only exercise catalogue with optional muscle group filtering, case-insensitive name search, and pagination.",
)
def list_exercises(
    muscle_group: MuscleGroup | None = Query(
        default=None,
        description="Filter exercises by primary muscle group.",
    ),
    search: str | None = Query(
        default=None,
        max_length=100,
        description="Optional case-insensitive substring search against exercise name.",
    ),
    limit: int = Query(
        default=50,
        ge=1,
        le=100,
        description="Maximum number of exercises to return.",
    ),
    offset: int = Query(
        default=0,
        ge=0,
        description="Number of matching exercises to skip.",
    ),
    db: Session = Depends(get_db),
) -> ExerciseListResponse:
    """Query catalogue exercises with deterministic ordering and safe filtering."""
    stmt = select(Exercise)

    if muscle_group is not None:
        stmt = stmt.where(Exercise.muscle_group == muscle_group)

    normalized_search = search.strip() if search is not None else ""
    if normalized_search:
        escaped_search = _escape_like_pattern(normalized_search)
        stmt = stmt.where(Exercise.name.ilike(f"%{escaped_search}%", escape="\\"))

    count_stmt = select(func.count()).select_from(stmt.subquery())
    ordered_stmt = (
        stmt.order_by(
            Exercise.muscle_group.asc(),
            Exercise.name.asc(),
            Exercise.id.asc(),
        )
        .offset(offset)
        .limit(limit)
    )

    try:
        total = db.scalar(count_stmt) or 0
        rows = db.scalars(ordered_stmt).all()
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    return ExerciseListResponse(
        items=[ExerciseResponse.model_validate(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post(
    "",
    response_model=ExerciseResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create custom exercise",
    description="Add a new exercise to the catalogue when it is not already listed.",
    responses={
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_409_CONFLICT: {"description": "Exercise already exists"},
    },
)
def create_exercise(
    payload: ExerciseCreateRequest,
    _current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ExerciseResponse:
    """Create a custom exercise in the catalogue for immediate workout logging."""
    try:
        existing = db.scalar(
            select(Exercise).where(func.lower(Exercise.name) == payload.name.lower())
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Exercise '{existing.name}' already exists in the catalogue.",
            )

        exercise = Exercise(
            id=_build_custom_exercise_id(payload.name, db),
            name=payload.name,
            muscle_group=payload.muscle_group,
            is_bodyweight=payload.is_bodyweight,
        )
        db.add(exercise)
        db.commit()
        db.refresh(exercise)
    except HTTPException:
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An exercise with this identifier already exists.",
        ) from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    return ExerciseResponse.model_validate(exercise)


@router.get(
    "/{exercise_id}",
    response_model=ExerciseResponse,
    status_code=status.HTTP_200_OK,
    summary="Get exercise by ID",
    description="Return a single catalogue exercise by its stable slug identifier.",
    responses={
        status.HTTP_404_NOT_FOUND: {"description": "Exercise not found"},
    },
)
def get_exercise(
    exercise_id: str,
    db: Session = Depends(get_db),
) -> ExerciseResponse:
    """Retrieve one catalogue exercise or return 404 if it does not exist."""
    try:
        exercise = db.get(Exercise, exercise_id)
    except SQLAlchemyError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database is currently unavailable.",
        ) from exc

    if exercise is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Exercise '{exercise_id}' was not found.",
        )

    return ExerciseResponse.model_validate(exercise)
