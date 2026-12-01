import pytest
from pydantic import ValidationError

from app.config import Settings


def test_default_settings_are_valid() -> None:
    settings = Settings(_env_file=None)
    assert settings.APP_NAME == "EVOLV API"
    assert settings.APP_ENV == "development"
    assert settings.DATABASE_URL.startswith("postgresql+psycopg://")
    assert settings.cors_origins_list == ["http://localhost:5173"]


def test_cors_origins_parses_comma_separated_values() -> None:
    settings = Settings(
        _env_file=None,
        CORS_ORIGINS="http://localhost:5173, http://127.0.0.1:5173 ",
    )
    assert settings.cors_origins_list == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


def test_invalid_database_url_raises_validation_error() -> None:
    with pytest.raises(ValidationError, match="PostgreSQL connection URL"):
        Settings(_env_file=None, DATABASE_URL="sqlite:///./local.db")


def test_invalid_app_env_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, APP_ENV="staging")  # type: ignore[arg-type]
