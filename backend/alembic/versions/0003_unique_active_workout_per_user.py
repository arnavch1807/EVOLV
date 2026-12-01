"""Enforce at most one active workout session per user.

Revision ID: 0003_unique_active_workout_per_user
Revises: 0002_legacy_migration_records
Create Date: 2026-12-01 17:15:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_unique_active_workout_per_user"
down_revision: str | Sequence[str] | None = "0002_legacy_migration_records"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create partial unique index for active workout sessions per user."""
    op.create_index(
        "uq_workout_sessions_one_active_per_user",
        "workout_sessions",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'active'"),
        sqlite_where=sa.text("status = 'active'"),
    )


def downgrade() -> None:
    """Drop partial unique index for active workout sessions per user."""
    op.drop_index(
        "uq_workout_sessions_one_active_per_user",
        table_name="workout_sessions",
    )
