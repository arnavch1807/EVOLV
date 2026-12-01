"""Initial EVOLV database schema.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-01 15:10:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0001_initial_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create initial EVOLV tables, constraints, and indexes."""
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("display_name", sa.String(length=60), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email"),
    )

    op.create_table(
        "exercises",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("muscle_group", sa.String(length=32), nullable=False),
        sa.Column("is_bodyweight", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "muscle_group IN ('Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Legs', 'Core')",
            name="ck_exercises_muscle_group",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_exercises_muscle_group_name",
        "exercises",
        ["muscle_group", "name"],
        unique=False,
    )

    op.create_table(
        "workout_sessions",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=60), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('active', 'completed', 'cancelled')",
            name="ck_workout_sessions_status",
        ),
        sa.CheckConstraint(
            "duration_seconds IS NULL OR duration_seconds >= 0",
            name="ck_workout_sessions_duration_nonneg",
        ),
        sa.CheckConstraint(
            "(status != 'completed') OR (completed_at IS NOT NULL AND duration_seconds IS NOT NULL)",
            name="ck_workout_sessions_completed_fields",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workout_sessions_user_status_completed",
        "workout_sessions",
        ["user_id", "status", "completed_at"],
        unique=False,
    )

    op.create_table(
        "workout_exercises",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("workout_session_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("exercise_id", sa.String(length=64), nullable=True),
        sa.Column("exercise_name_snapshot", sa.String(length=120), nullable=False),
        sa.Column("muscle_group_snapshot", sa.String(length=32), nullable=False),
        sa.Column("is_bodyweight_snapshot", sa.Boolean(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("position >= 0", name="ck_workout_exercises_position_nonneg"),
        sa.ForeignKeyConstraint(["exercise_id"], ["exercises.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["workout_session_id"],
            ["workout_sessions.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workout_exercises_session_position",
        "workout_exercises",
        ["workout_session_id", "position"],
        unique=False,
    )

    op.create_table(
        "workout_sets",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("workout_exercise_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("set_number", sa.Integer(), nullable=False),
        sa.Column("repetitions", sa.Integer(), nullable=False),
        sa.Column("weight", sa.Numeric(precision=7, scale=2), nullable=True),
        sa.Column("is_completed", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("set_number > 0", name="ck_workout_sets_set_number_pos"),
        sa.CheckConstraint("repetitions >= 0", name="ck_workout_sets_reps_nonneg"),
        sa.CheckConstraint(
            "weight IS NULL OR weight >= 0",
            name="ck_workout_sets_weight_nonneg",
        ),
        sa.ForeignKeyConstraint(
            ["workout_exercise_id"],
            ["workout_exercises.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_workout_sets_exercise_set_number",
        "workout_sets",
        ["workout_exercise_id", "set_number"],
        unique=False,
    )

    op.create_table(
        "meals",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("category", sa.String(length=16), nullable=False),
        sa.Column("meal_date", sa.Date(), nullable=False),
        sa.Column("logged_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "category IN ('Breakfast', 'Lunch', 'Dinner', 'Snacks')",
            name="ck_meals_category",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "meal_date",
            "category",
            name="uq_meals_user_date_category",
        ),
    )
    op.create_index(
        "ix_meals_user_meal_date",
        "meals",
        ["user_id", "meal_date"],
        unique=False,
    )

    op.create_table(
        "meal_entries",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("meal_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("food_name", sa.String(length=80), nullable=False),
        sa.Column("quantity", sa.Numeric(precision=9, scale=2), nullable=False),
        sa.Column("quantity_unit", sa.String(length=16), nullable=False),
        sa.Column("calories", sa.Numeric(precision=8, scale=2), nullable=False),
        sa.Column("protein", sa.Numeric(precision=7, scale=2), nullable=False),
        sa.Column("carbohydrates", sa.Numeric(precision=7, scale=2), nullable=False),
        sa.Column("fats", sa.Numeric(precision=7, scale=2), nullable=False),
        sa.Column("notes", sa.String(length=120), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("quantity > 0", name="ck_meal_entries_quantity_pos"),
        sa.CheckConstraint(
            "quantity_unit IN ('g', 'ml', 'serving', 'piece')",
            name="ck_meal_entries_unit",
        ),
        sa.CheckConstraint("calories >= 0", name="ck_meal_entries_calories_nonneg"),
        sa.CheckConstraint("protein >= 0", name="ck_meal_entries_protein_nonneg"),
        sa.CheckConstraint("carbohydrates >= 0", name="ck_meal_entries_carbs_nonneg"),
        sa.CheckConstraint("fats >= 0", name="ck_meal_entries_fats_nonneg"),
        sa.ForeignKeyConstraint(["meal_id"], ["meals.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_meal_entries_meal_id", "meal_entries", ["meal_id"], unique=False)

    op.create_table(
        "nutrition_targets",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("daily_calories", sa.Numeric(precision=8, scale=2), nullable=True),
        sa.Column("protein_target", sa.Numeric(precision=7, scale=2), nullable=True),
        sa.Column("carbohydrates_target", sa.Numeric(precision=7, scale=2), nullable=True),
        sa.Column("fats_target", sa.Numeric(precision=7, scale=2), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "daily_calories IS NULL OR daily_calories > 0",
            name="ck_nutrition_targets_calories_pos",
        ),
        sa.CheckConstraint(
            "protein_target IS NULL OR protein_target > 0",
            name="ck_nutrition_targets_protein_pos",
        ),
        sa.CheckConstraint(
            "carbohydrates_target IS NULL OR carbohydrates_target > 0",
            name="ck_nutrition_targets_carbs_pos",
        ),
        sa.CheckConstraint(
            "fats_target IS NULL OR fats_target > 0",
            name="ck_nutrition_targets_fats_pos",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )

    op.create_table(
        "xp_ledger",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("event_key", sa.String(length=128), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("source_id", sa.String(length=128), nullable=True),
        sa.Column("xp_amount", sa.Integer(), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=False),
        sa.Column("activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "event_type IN ('workout_completed', 'meal_logged')",
            name="ck_xp_ledger_event_type",
        ),
        sa.CheckConstraint(
            "source_type IN ('workout', 'meal')",
            name="ck_xp_ledger_source_type",
        ),
        sa.CheckConstraint("xp_amount > 0", name="ck_xp_ledger_xp_amount_pos"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "event_key",
            name="uq_xp_ledger_user_event_key",
        ),
    )
    op.create_index(
        "ix_xp_ledger_user_created_at",
        "xp_ledger",
        ["user_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    """Drop all initial EVOLV tables and indexes in reverse dependency order."""
    op.drop_index("ix_xp_ledger_user_created_at", table_name="xp_ledger")
    op.drop_table("xp_ledger")

    op.drop_table("nutrition_targets")

    op.drop_index("ix_meal_entries_meal_id", table_name="meal_entries")
    op.drop_table("meal_entries")

    op.drop_index("ix_meals_user_meal_date", table_name="meals")
    op.drop_table("meals")

    op.drop_index("ix_workout_sets_exercise_set_number", table_name="workout_sets")
    op.drop_table("workout_sets")

    op.drop_index("ix_workout_exercises_session_position", table_name="workout_exercises")
    op.drop_table("workout_exercises")

    op.drop_index(
        "ix_workout_sessions_user_status_completed",
        table_name="workout_sessions",
    )
    op.drop_table("workout_sessions")

    op.drop_index("ix_exercises_muscle_group_name", table_name="exercises")
    op.drop_table("exercises")

    op.drop_table("users")
