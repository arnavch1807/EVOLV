from __future__ import annotations

import argparse
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.workout import Exercise


@dataclass(frozen=True, slots=True)
class ExerciseSeedItem:
    """Immutable definition of a default catalogue exercise."""

    id: str
    name: str
    muscle_group: str
    is_bodyweight: bool = False


@dataclass(frozen=True, slots=True)
class ExerciseSeedResult:
    """Summary of an exercise catalogue seed run."""

    inserted: int
    updated: int
    skipped: int
    total_catalogue: int


# Authoritative initial exercise catalogue mirrored from frontend/src/data/exercises.ts
INITIAL_EXERCISES: tuple[ExerciseSeedItem, ...] = (
    # Chest
    ExerciseSeedItem("chest-barbell-bench", "Barbell Bench Press", "Chest"),
    ExerciseSeedItem("chest-incline-db", "Incline Dumbbell Press", "Chest"),
    ExerciseSeedItem("chest-cable-fly", "Cable Chest Fly", "Chest"),
    ExerciseSeedItem("chest-push-up", "Push-Up", "Chest", is_bodyweight=True),
    # Back
    ExerciseSeedItem("back-pull-up", "Pull-Up", "Back", is_bodyweight=True),
    ExerciseSeedItem("back-barbell-row", "Barbell Bent-Over Row", "Back"),
    ExerciseSeedItem("back-lat-pulldown", "Lat Pulldown", "Back"),
    ExerciseSeedItem("back-seated-row", "Seated Cable Row", "Back"),
    # Shoulders
    ExerciseSeedItem("shoulders-ohp", "Overhead Barbell Press", "Shoulders"),
    ExerciseSeedItem("shoulders-db-press", "Seated Dumbbell Press", "Shoulders"),
    ExerciseSeedItem("shoulders-lat-raise", "Lateral Raise", "Shoulders"),
    ExerciseSeedItem("shoulders-face-pull", "Face Pull", "Shoulders"),
    # Biceps
    ExerciseSeedItem("biceps-bb-curl", "Barbell Curl", "Biceps"),
    ExerciseSeedItem("biceps-incline-db", "Incline Dumbbell Curl", "Biceps"),
    ExerciseSeedItem("biceps-hammer-curl", "Hammer Curl", "Biceps"),
    # Triceps
    ExerciseSeedItem("triceps-pushdown", "Cable Triceps Pushdown", "Triceps"),
    ExerciseSeedItem("triceps-skullcrusher", "EZ-Bar Skullcrusher", "Triceps"),
    ExerciseSeedItem("triceps-dip", "Parallel Bar Dip", "Triceps", is_bodyweight=True),
    # Legs
    ExerciseSeedItem("legs-back-squat", "Barbell Back Squat", "Legs"),
    ExerciseSeedItem("legs-rdl", "Romanian Deadlift", "Legs"),
    ExerciseSeedItem("legs-leg-press", "Leg Press", "Legs"),
    ExerciseSeedItem("legs-walking-lunge", "Walking Lunge", "Legs"),
    ExerciseSeedItem("legs-calf-raise", "Standing Calf Raise", "Legs"),
    # Core
    ExerciseSeedItem("core-hanging-leg-raise", "Hanging Leg Raise", "Core", is_bodyweight=True),
    ExerciseSeedItem("core-cable-crunch", "Cable Crunch", "Core"),
    ExerciseSeedItem("core-ab-wheel", "Ab Wheel Rollout", "Core", is_bodyweight=True),
)


def seed_exercises(
    db: Session,
    *,
    update_existing: bool = False,
) -> ExerciseSeedResult:
    """
    Idempotently seed the initial exercise catalogue.

    - Existing exercises are preserved without overwriting manual edits unless
      `update_existing=True` is explicitly requested.
    - User records and custom exercises are never deleted.
    """
    existing_by_id = {
        row.id: row
        for row in db.scalars(select(Exercise)).all()
    }

    inserted = 0
    updated = 0
    skipped = 0

    for item in INITIAL_EXERCISES:
        existing = existing_by_id.get(item.id)
        if existing is None:
            db.add(
                Exercise(
                    id=item.id,
                    name=item.name,
                    muscle_group=item.muscle_group,
                    is_bodyweight=item.is_bodyweight,
                )
            )
            inserted += 1
            continue

        if update_existing and (
            existing.name != item.name
            or existing.muscle_group != item.muscle_group
            or existing.is_bodyweight != item.is_bodyweight
        ):
            existing.name = item.name
            existing.muscle_group = item.muscle_group
            existing.is_bodyweight = item.is_bodyweight
            updated += 1
        else:
            skipped += 1

    db.commit()
    return ExerciseSeedResult(
        inserted=inserted,
        updated=updated,
        skipped=skipped,
        total_catalogue=len(INITIAL_EXERCISES),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed the EVOLV exercise catalogue.")
    parser.add_argument(
        "--update-existing",
        action="store_true",
        help="Update existing seeded rows if their canonical attributes changed.",
    )
    args = parser.parse_args()

    with SessionLocal() as db:
        result = seed_exercises(db, update_existing=args.update_existing)
        print(
            "Exercise seed complete: "
            f"inserted={result.inserted}, updated={result.updated}, "
            f"skipped={result.skipped}, total_catalogue={result.total_catalogue}"
        )


if __name__ == "__main__":
    main()
