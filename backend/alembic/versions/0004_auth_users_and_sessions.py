"""Add user authentication columns and user_sessions table.

Revision ID: 0004_auth_users_and_sessions
Revises: 0003_unique_active_workout
Create Date: 2026-12-01 18:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

revision: str = "0004_auth_users_and_sessions"
down_revision: str | Sequence[str] | None = "0003_unique_active_workout"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """
    Safely add auth fields to users and create user_sessions.

    Note on downgrade: normalizing existing non-null email addresses (trimming
    surrounding whitespace and lowercasing) is not reversed on downgrade because
    prior capitalization/whitespace formatting is not retained.
    """
    if not context.is_offline_mode():
        conn = op.get_bind()
        blank_emails = conn.execute(
            sa.text(
                "SELECT COUNT(*) FROM users "
                "WHERE email IS NOT NULL AND BTRIM(email) = ''"
            )
        ).scalar()
        if blank_emails:
            raise RuntimeError(
                "Migration aborted: empty or whitespace-only email addresses exist in users. "
                "Set them to NULL or valid emails before applying 0004."
            )

        duplicates = conn.execute(
            sa.text(
                "SELECT LOWER(BTRIM(email)) AS norm_email, COUNT(*) AS cnt "
                "FROM users "
                "WHERE email IS NOT NULL "
                "GROUP BY LOWER(BTRIM(email)) "
                "HAVING COUNT(*) > 1"
            )
        ).fetchall()
        if duplicates:
            colliding = ", ".join(f"{row[0]} ({row[1]})" for row in duplicates)
            raise RuntimeError(
                "Migration aborted: duplicate normalized email addresses exist in users: "
                f"{colliding}. Resolve collisions manually before applying 0004."
            )
        conn.execute(
            sa.text(
                "UPDATE users SET email = LOWER(BTRIM(email)) "
                "WHERE email IS NOT NULL AND email <> LOWER(BTRIM(email))"
            )
        )

    op.add_column("users", sa.Column("password_hash", sa.String(length=255), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "auth_provider",
            sa.String(length=32),
            server_default="local",
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "is_active",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "is_email_verified",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "token_version",
            sa.Integer(),
            server_default="1",
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_check_constraint(
        "ck_users_token_version_positive",
        "users",
        "token_version >= 1",
    )
    op.create_check_constraint(
        "ck_users_email_non_blank",
        "users",
        "email IS NULL OR length(trim(email)) > 0",
    )
    op.create_index(
        "uq_users_email_lower",
        "users",
        [sa.text("lower(email)")],
        unique=True,
        postgresql_where=sa.text("email IS NOT NULL"),
        sqlite_where=sa.text("email IS NOT NULL"),
    )

    op.create_table(
        "user_sessions",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("token_family_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("refresh_token_hash", sa.String(length=64), nullable=False),
        sa.Column("replaced_by_session_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("user_agent", sa.String(length=255), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["replaced_by_session_id"],
            ["user_sessions.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("refresh_token_hash", name="uq_user_sessions_token_hash"),
    )
    op.create_index(
        "ix_user_sessions_user_id_revoked",
        "user_sessions",
        ["user_id", "revoked_at"],
    )
    op.create_index(
        "ix_user_sessions_family_id",
        "user_sessions",
        ["token_family_id"],
    )


def downgrade() -> None:
    """Drop user_sessions and remove auth columns from users."""
    op.drop_index("ix_user_sessions_family_id", table_name="user_sessions")
    op.drop_index("ix_user_sessions_user_id_revoked", table_name="user_sessions")
    op.drop_table("user_sessions")

    op.drop_index("uq_users_email_lower", table_name="users")
    op.drop_constraint("ck_users_email_non_blank", "users", type_="check")
    op.drop_constraint("ck_users_token_version_positive", "users", type_="check")
    op.drop_column("users", "last_login_at")
    op.drop_column("users", "token_version")
    op.drop_column("users", "is_email_verified")
    op.drop_column("users", "is_active")
    op.drop_column("users", "auth_provider")
    op.drop_column("users", "password_hash")
