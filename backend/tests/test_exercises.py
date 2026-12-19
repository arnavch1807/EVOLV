from __future__ import annotations

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import create_app
from app.models.workout import Exercise
from app.seeds.exercises import INITIAL_EXERCISES, seed_exercises


@pytest.fixture()
def test_db_factory():
    """Create an isolated thread-safe in-memory SQLite database for endpoint tests."""
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)

    try:
        yield TestingSession
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def client(test_db_factory) -> Generator[TestClient, None, None]:
    """Return a FastAPI TestClient wired to the isolated test database."""
    app = create_app()

    def _override_get_db() -> Generator[Session, None, None]:
        db = test_db_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture()
def seeded_client(client: TestClient, test_db_factory) -> TestClient:
    """Populate the isolated test database with the canonical exercise catalogue."""
    with test_db_factory() as db:
        seed_exercises(db)
    return client


def test_exercise_routes_registered_and_in_openapi(client: TestClient) -> None:
    openapi = client.get("/openapi.json").json()
    paths = openapi["paths"]
    assert "/api/v1/exercises" in paths
    assert "get" in paths["/api/v1/exercises"]
    assert "/api/v1/exercises/{exercise_id}" in paths
    assert "get" in paths["/api/v1/exercises/{exercise_id}"]


def test_empty_catalogue_returns_empty_list(client: TestClient) -> None:
    response = client.get("/api/v1/exercises")
    assert response.status_code == 200
    assert response.json() == {
        "items": [],
        "total": 0,
        "limit": 50,
        "offset": 0,
    }


def test_list_all_seeded_exercises_and_preserve_ids(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises")
    assert response.status_code == 200

    payload = response.json()
    assert payload["total"] == 26
    assert payload["limit"] == 50
    assert payload["offset"] == 0
    assert len(payload["items"]) == 26

    returned_ids = {item["id"] for item in payload["items"]}
    expected_ids = {item.id for item in INITIAL_EXERCISES}
    assert returned_ids == expected_ids


def test_deterministic_ordering_and_pagination(seeded_client: TestClient) -> None:
    full = seeded_client.get("/api/v1/exercises").json()["items"]
    expected_order = sorted(
        full,
        key=lambda item: (item["muscle_group"], item["name"], item["id"]),
    )
    assert full == expected_order

    page_1 = seeded_client.get("/api/v1/exercises?limit=10&offset=0").json()
    page_2 = seeded_client.get("/api/v1/exercises?limit=10&offset=10").json()
    page_3 = seeded_client.get("/api/v1/exercises?limit=10&offset=20").json()

    assert page_1["total"] == 26
    assert len(page_1["items"]) == 10
    assert len(page_2["items"]) == 10
    assert len(page_3["items"]) == 6
    assert page_1["items"] + page_2["items"] + page_3["items"] == full


def test_filter_by_muscle_group(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises?muscle_group=Chest")
    assert response.status_code == 200

    payload = response.json()
    assert payload["total"] == 4
    assert all(item["muscle_group"] == "Chest" for item in payload["items"])
    assert [item["id"] for item in payload["items"]] == [
        "chest-barbell-bench",
        "chest-cable-fly",
        "chest-incline-db",
        "chest-push-up",
    ]


def test_search_by_name_case_insensitive_and_like_safe(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises?search=bArBeLl")
    assert response.status_code == 200

    payload = response.json()
    assert payload["total"] == 5
    assert all("barbell" in item["name"].lower() for item in payload["items"])

    # SQL LIKE wildcard '%' must be escaped and not match all rows
    wildcard_response = seeded_client.get("/api/v1/exercises?search=%25")
    assert wildcard_response.status_code == 200
    assert wildcard_response.json()["total"] == 0


def test_combined_muscle_group_and_search(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises?muscle_group=Chest&search=press")
    assert response.status_code == 200

    payload = response.json()
    assert payload["total"] == 2
    assert [item["id"] for item in payload["items"]] == [
        "chest-barbell-bench",
        "chest-incline-db",
    ]


def test_get_existing_exercise_by_id(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises/chest-push-up")
    assert response.status_code == 200
    assert response.json() == {
        "id": "chest-push-up",
        "name": "Push-Up",
        "muscle_group": "Chest",
        "is_bodyweight": True,
    }


def test_get_unknown_exercise_returns_404(seeded_client: TestClient) -> None:
    response = seeded_client.get("/api/v1/exercises/does-not-exist")
    assert response.status_code == 404
    assert response.json()["detail"] == "Exercise 'does-not-exist' was not found."


@pytest.mark.parametrize(
    "query_string",
    [
        "muscle_group=Forearms",
        "limit=0",
        "limit=101",
        "offset=-1",
    ],
)
def test_invalid_query_parameters_return_422(
    seeded_client: TestClient,
    query_string: str,
) -> None:
    response = seeded_client.get(f"/api/v1/exercises?{query_string}")
    assert response.status_code == 422


def test_seed_idempotency_and_manual_edit_preservation(test_db_factory) -> None:
    with test_db_factory() as db:
        first = seed_exercises(db)
        assert first.inserted == 26
        assert first.updated == 0
        assert first.skipped == 0
        assert first.total_catalogue == 26

        # Re-running seed must not duplicate or overwrite rows
        second = seed_exercises(db)
        assert second.inserted == 0
        assert second.updated == 0
        assert second.skipped == 26

        # Simulate a manually maintained name edit
        bench = db.get(Exercise, "chest-barbell-bench")
        assert bench is not None
        bench.name = "Flat Barbell Bench Press"
        db.commit()

        # Default policy preserves manual edit
        third = seed_exercises(db)
        assert third.skipped == 26
        db.expire_all()
        assert db.get(Exercise, "chest-barbell-bench").name == "Flat Barbell Bench Press"

        # Explicit update_existing=True reconciles back to canonical catalogue
        fourth = seed_exercises(db, update_existing=True)
        assert fourth.updated == 1
        assert fourth.skipped == 25
        db.expire_all()
        assert db.get(Exercise, "chest-barbell-bench").name == "Barbell Bench Press"


def test_exercise_creation_requires_auth_and_persists_custom_exercise(
    seeded_client: TestClient,
) -> None:
    unauth_resp = seeded_client.post(
        "/api/v1/exercises",
        json={"name": "Cable Face Pull", "muscle_group": "Shoulders", "is_bodyweight": False},
    )
    assert unauth_resp.status_code == 401

    delete_resp = seeded_client.delete("/api/v1/exercises/chest-barbell-bench")
    assert delete_resp.status_code == 405

    reg_resp = seeded_client.post(
        "/api/v1/auth/register",
        json={
            "display_name": "Custom Athlete",
            "email": "custom@evolv.local",
            "password": "StrongPassword123!",
        },
    )
    assert reg_resp.status_code == 201
    token = reg_resp.json()["access_token"]

    created = seeded_client.post(
        "/api/v1/exercises",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "Cable Face Pull", "muscle_group": "Shoulders", "is_bodyweight": False},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["id"].startswith("custom-cable-face-pull")
    assert body["name"] == "Cable Face Pull"
    assert body["muscle_group"] == "Shoulders"
    assert body["is_bodyweight"] is False

    duplicate = seeded_client.post(
        "/api/v1/exercises",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": "  cable face pull  ", "muscle_group": "Shoulders", "is_bodyweight": False},
    )
    assert duplicate.status_code == 409

    listed = seeded_client.get("/api/v1/exercises", params={"search": "Cable Face Pull"})
    assert listed.status_code == 200
    assert listed.json()["total"] == 1


def test_database_error_returns_safe_503_without_leaking_details() -> None:
    app = create_app()

    class _FailingSession:
        def scalar(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@host/db"))

        def get(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@host/db"))

    def _failing_db():
        yield _FailingSession()

    app.dependency_overrides[get_db] = _failing_db
    with TestClient(app) as failing_client:
        list_resp = failing_client.get("/api/v1/exercises")
        detail_resp = failing_client.get("/api/v1/exercises/chest-barbell-bench")

    assert list_resp.status_code == 503
    assert list_resp.json() == {"detail": "Database is currently unavailable."}
    assert "secret" not in list_resp.text
    assert "SELECT" not in list_resp.text

    assert detail_resp.status_code == 503
    assert detail_resp.json() == {"detail": "Database is currently unavailable."}
