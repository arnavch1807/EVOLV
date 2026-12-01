from __future__ import annotations

import argparse
import sys
import uuid

from sqlalchemy import select

from app.config import get_settings
from app.database import SessionLocal
from app.models.user import User

DEFAULT_DEV_USER_ID = uuid.UUID("11111111-1111-4111-8111-111111111111")


def ensure_dev_user(
    *,
    user_id: uuid.UUID = DEFAULT_DEV_USER_ID,
    display_name: str = "Arnav",
    email: str | None = "arnav.dev@evolv.local",
) -> tuple[User, bool]:
    """
    Create the explicit local development user if it does not already exist.

    Refuses to run when APP_ENV == 'production'.
    """
    settings = get_settings()
    if settings.APP_ENV == "production":
        raise RuntimeError("Development user seeding is forbidden in production.")

    with SessionLocal() as db:
        existing = db.get(User, user_id)
        if existing is not None:
            return existing, False

        if email is not None:
            email_owner = db.scalar(select(User).where(User.email == email))
            if email_owner is not None:
                return email_owner, False

        user = User(id=user_id, display_name=display_name, email=email)
        db.add(user)
        db.commit()
        db.refresh(user)
        return user, True


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Provision an explicit local development user for EVOLV."
    )
    parser.add_argument(
        "--id",
        dest="user_id",
        default=str(DEFAULT_DEV_USER_ID),
        help="UUID for the development user.",
    )
    parser.add_argument("--display-name", default="Arnav", help="Display name.")
    parser.add_argument(
        "--email",
        default="arnav.dev@evolv.local",
        help="Optional email address.",
    )
    args = parser.parse_args()

    try:
        user, created = ensure_dev_user(
            user_id=uuid.UUID(args.user_id),
            display_name=args.display_name,
            email=args.email,
        )
    except (RuntimeError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)

    status_label = "created" if created else "already exists"
    print(f"Development user {status_label}: id={user.id} display_name={user.display_name}")


if __name__ == "__main__":
    main()
