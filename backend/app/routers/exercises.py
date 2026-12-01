from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.workout import Exercise
from app.schemas.exercise import ExerciseListResponse, ExerciseResponse, MuscleGroup

router = APIRouter(prefix="/exercises", tags=["exercises"])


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
