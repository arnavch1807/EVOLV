from collections.abc import Generator

from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.config import Settings
from app.database import get_db
from app.main import create_app


class HealthySession:
    def execute(self, _statement: object) -> None:
        return None


class FailingSession:
    def execute(self, _statement: object) -> None:
        raise OperationalError("SELECT 1", {}, Exception("connection refused"))


def test_app_initialization_sets_title_and_routes() -> None:
    settings = Settings(_env_file=None, APP_NAME="EVOLV Test API")
    application = create_app(settings_override=settings)
    assert application.title == "EVOLV Test API"
    route_paths = set(application.openapi()["paths"].keys())
    assert "/api/v1/health/live" in route_paths
    assert "/api/v1/health/ready" in route_paths


def test_liveness_returns_200_without_database() -> None:
    application = create_app(Settings(_env_file=None))
    client = TestClient(application)

    response = client.get("/api/v1/health/live")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "EVOLV API",
        "environment": "development",
    }


def test_readiness_returns_200_when_database_succeeds() -> None:
    application = create_app(Settings(_env_file=None))

    def override_get_db() -> Generator[HealthySession, None, None]:
        yield HealthySession()

    application.dependency_overrides[get_db] = override_get_db
    client = TestClient(application)

    response = client.get("/api/v1/health/ready")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "database": "connected",
    }


def test_readiness_returns_503_safely_when_database_fails() -> None:
    application = create_app(Settings(_env_file=None))

    def override_get_db() -> Generator[FailingSession, None, None]:
        yield FailingSession()

    application.dependency_overrides[get_db] = override_get_db
    client = TestClient(application)

    response = client.get("/api/v1/health/ready")
    assert response.status_code == 503
    body = response.json()
    assert body == {
        "status": "unavailable",
        "database": "disconnected",
    }
    assert "postgres" not in response.text.lower()
    assert "connection refused" not in response.text.lower()
