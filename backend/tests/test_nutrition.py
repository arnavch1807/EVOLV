from __future__ import annotations

import uuid
from collections.abc import Generator
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import create_app
from app.models.nutrition import Meal, MealEntry, NutritionTarget
from app.models.user import User


@pytest.fixture()
def db_factory():
    """Isolated thread-safe SQLite in-memory database with foreign keys enabled."""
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
    with TestingSession() as db:
        user_a = User(display_name="Arnav", email="arnav@evolv.fit")
        user_b = User(display_name="Riya", email="riya@evolv.fit")
        db.add_all([user_a, user_b])
        db.commit()
        user_a_id = user_a.id
        user_b_id = user_b.id

    try:
        yield TestingSession, user_a_id, user_b_id
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def client(db_factory) -> Generator[TestClient, None, None]:
    TestingSession, _user_a_id, _user_b_id = db_factory
    app = create_app()

    def _override_get_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _headers(user_id: uuid.UUID) -> dict[str, str]:
    return {"X-Dev-User-Id": str(user_id)}


def test_create_meal_with_entries_retrieve_update_and_delete(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    # Create meal with 2 entries atomically
    created = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "notes": "Post-run breakfast",
            "entries": [
                {
                    "food_name": "Rolled Oats",
                    "quantity": "80.00",
                    "quantity_unit": "g",
                    "calories": "304.00",
                    "protein": "10.40",
                    "carbohydrates": "54.00",
                    "fats": "5.20",
                },
                {
                    "food_name": "Whey Isolate",
                    "quantity": "1.00",
                    "quantity_unit": "serving",
                    "calories": "120.00",
                    "protein": "25.00",
                    "carbohydrates": "2.00",
                    "fats": "1.00",
                },
            ],
        },
        headers=headers,
    )
    assert created.status_code == 201
    meal = created.json()
    assert meal["category"] == "Breakfast"
    assert meal["meal_date"] == "2026-12-01"
    assert meal["notes"] == "Post-run breakfast"
    assert len(meal["entries"]) == 2
    assert meal["totals"] == {
        "calories": "424.0",
        "protein": "35.4",
        "carbohydrates": "56.0",
        "fats": "6.2",
    }

    # Duplicate (user, meal_date, category) returns 409 Conflict
    dup = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [],
        },
        headers=headers,
    )
    assert dup.status_code == 409

    # Retrieve single meal
    fetched = client.get(f"/api/v1/nutrition/meals/{meal['id']}", headers=headers)
    assert fetched.status_code == 200
    assert fetched.json()["id"] == meal["id"]

    # Partial update: omit notes -> preserved; explicit notes: null -> cleared
    renamed = client.patch(
        f"/api/v1/nutrition/meals/{meal['id']}",
        json={"category": "Lunch"},
        headers=headers,
    )
    assert renamed.status_code == 200
    assert renamed.json()["category"] == "Lunch"
    assert renamed.json()["notes"] == "Post-run breakfast"

    cleared_notes = client.patch(
        f"/api/v1/nutrition/meals/{meal['id']}",
        json={"notes": None},
        headers=headers,
    )
    assert cleared_notes.status_code == 200
    assert cleared_notes.json()["notes"] is None

    # Delete meal cascades entries
    deleted = client.delete(f"/api/v1/nutrition/meals/{meal['id']}", headers=headers)
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/nutrition/meals/{meal['id']}", headers=headers).status_code == 404
    with TestingSession() as db:
        assert db.scalars(select(MealEntry)).all() == []


def test_list_meals_empty_date_and_invalid_inputs(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    empty = client.get("/api/v1/nutrition/meals?meal_date=2026-12-01", headers=headers)
    assert empty.status_code == 200
    assert empty.json() == {
        "meal_date": "2026-12-01",
        "meals": [],
        "daily_totals": {
            "calories": "0.0",
            "protein": "0.0",
            "carbohydrates": "0.0",
            "fats": "0.0",
        },
    }

    assert (
        client.post(
            "/api/v1/nutrition/meals",
            json={"category": "Brunch", "meal_date": "2026-12-01"},
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/nutrition/meals",
            json={"category": "Breakfast", "meal_date": "not-a-date"},
            headers=headers,
        ).status_code
        == 422
    )


def test_food_entry_crud_validation_and_ownership_chain(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    meal_a1 = client.post(
        "/api/v1/nutrition/meals",
        json={"category": "Dinner", "meal_date": "2026-12-01"},
        headers=headers_a,
    ).json()
    meal_a2 = client.post(
        "/api/v1/nutrition/meals",
        json={"category": "Snacks", "meal_date": "2026-12-01"},
        headers=headers_a,
    ).json()
    meal_b = client.post(
        "/api/v1/nutrition/meals",
        json={"category": "Dinner", "meal_date": "2026-12-01"},
        headers=headers_b,
    ).json()

    # Add entry
    added = client.post(
        f"/api/v1/nutrition/meals/{meal_a1['id']}/entries",
        json={
            "food_name": "Grilled Salmon",
            "quantity": "150.00",
            "quantity_unit": "g",
            "calories": "312.00",
            "protein": "34.00",
            "carbohydrates": "0.00",
            "fats": "18.50",
            "notes": "Air fried",
        },
        headers=headers_a,
    )
    assert added.status_code == 201
    entry = added.json()

    # Partial update: preserve notes when omitted, then clear with explicit null
    patched = client.patch(
        f"/api/v1/nutrition/meals/{meal_a1['id']}/entries/{entry['id']}",
        json={"calories": "320.00"},
        headers=headers_a,
    )
    assert patched.status_code == 200
    assert patched.json()["calories"] == "320.00"
    assert patched.json()["notes"] == "Air fried"

    cleared = client.patch(
        f"/api/v1/nutrition/meals/{meal_a1['id']}/entries/{entry['id']}",
        json={"notes": None},
        headers=headers_a,
    )
    assert cleared.status_code == 200
    assert cleared.json()["notes"] is None

    # Invalid negative value, excessive precision, and null required field
    assert (
        client.post(
            f"/api/v1/nutrition/meals/{meal_a1['id']}/entries",
            json={
                "food_name": "Bad",
                "quantity": "10",
                "quantity_unit": "g",
                "calories": "-5",
                "protein": "1",
                "carbohydrates": "1",
                "fats": "1",
            },
            headers=headers_a,
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/api/v1/nutrition/meals/{meal_a1['id']}/entries",
            json={
                "food_name": "Too Precise",
                "quantity": "10.123",
                "quantity_unit": "g",
                "calories": "10",
                "protein": "1",
                "carbohydrates": "1",
                "fats": "1",
            },
            headers=headers_a,
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/v1/nutrition/meals/{meal_a1['id']}/entries/{entry['id']}",
            json={"food_name": None},
            headers=headers_a,
        ).status_code
        == 422
    )

    # Wrong meal ID for same user -> 404
    assert (
        client.patch(
            f"/api/v1/nutrition/meals/{meal_a2['id']}/entries/{entry['id']}",
            json={"calories": "100.00"},
            headers=headers_a,
        ).status_code
        == 404
    )
    # Other user cannot access or delete entry -> 404
    assert (
        client.delete(
            f"/api/v1/nutrition/meals/{meal_a1['id']}/entries/{entry['id']}",
            headers=headers_b,
        ).status_code
        == 404
    )
    assert (
        client.get(f"/api/v1/nutrition/meals/{meal_b['id']}", headers=headers_a).status_code
        == 404
    )

    # Delete entry from correct meal succeeds
    assert (
        client.delete(
            f"/api/v1/nutrition/meals/{meal_a1['id']}/entries/{entry['id']}",
            headers=headers_a,
        ).status_code
        == 204
    )


def test_nutrition_targets_crud_validation_and_user_isolation(
    client: TestClient,
    db_factory,
) -> None:
    TestingSession, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    # Missing target
    missing = client.get("/api/v1/nutrition/targets", headers=headers_a)
    assert missing.status_code == 200
    assert missing.json() == {
        "daily_calories": None,
        "protein_target": None,
        "carbohydrates_target": None,
        "fats_target": None,
        "has_targets": False,
    }

    # Create target
    created = client.put(
        "/api/v1/nutrition/targets",
        json={
            "daily_calories": "2500.00",
            "protein_target": "180.00",
            "carbohydrates_target": "260.00",
            "fats_target": "75.00",
        },
        headers=headers_a,
    )
    assert created.status_code == 200
    assert created.json()["has_targets"] is True
    assert created.json()["daily_calories"] == "2500.00"

    # Update target (no duplicate row created)
    updated = client.put(
        "/api/v1/nutrition/targets",
        json={
            "daily_calories": "2650.00",
            "protein_target": "190.00",
            "carbohydrates_target": None,
            "fats_target": "80.00",
        },
        headers=headers_a,
    )
    assert updated.status_code == 200
    assert updated.json()["daily_calories"] == "2650.00"
    assert updated.json()["carbohydrates_target"] is None

    with TestingSession() as db:
        user_a_targets = db.scalars(
            select(NutritionTarget).where(NutritionTarget.user_id == user_a_id)
        ).all()
        assert len(user_a_targets) == 1

    # User B remains isolated
    assert client.get("/api/v1/nutrition/targets", headers=headers_b).json()["has_targets"] is False

    # Invalid zero/negative target rejected
    assert (
        client.put(
            "/api/v1/nutrition/targets",
            json={"daily_calories": "0"},
            headers=headers_a,
        ).status_code
        == 422
    )


def test_daily_nutrition_calculations_rounding_and_isolation(
    client: TestClient,
    db_factory,
) -> None:
    _, user_a_id, user_b_id = db_factory
    headers_a = _headers(user_a_id)
    headers_b = _headers(user_b_id)

    # Create meals out of category order; GET should return Breakfast, Lunch, Snacks
    snacks = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Snacks",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Snack A",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "100.15",
                    "protein": "0.15",
                    "carbohydrates": "12.34",
                    "fats": "2.05",
                }
            ],
        },
        headers=headers_a,
    ).json()
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Breakfast A",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "200.15",
                    "protein": "0.15",
                    "carbohydrates": "10.21",
                    "fats": "3.00",
                }
            ],
        },
        headers=headers_a,
    )
    # Different date (must be excluded)
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": "2026-12-02",
            "entries": [
                {
                    "food_name": "Other Day",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "999.00",
                    "protein": "99.00",
                    "carbohydrates": "99.00",
                    "fats": "99.00",
                }
            ],
        },
        headers=headers_a,
    )
    # Different user on same date (must be excluded)
    client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Lunch",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "User B Meal",
                    "quantity": "1",
                    "quantity_unit": "serving",
                    "calories": "888.00",
                    "protein": "88.00",
                    "carbohydrates": "88.00",
                    "fats": "88.00",
                }
            ],
        },
        headers=headers_b,
    )

    day_view = client.get("/api/v1/nutrition/meals?meal_date=2026-12-01", headers=headers_a).json()
    assert [m["category"] for m in day_view["meals"]] == ["Breakfast", "Snacks"]
    # 100.15+200.15 = 300.30 -> 300.3; 0.15+0.15 = 0.30 -> 0.3;
    # 12.34+10.21 = 22.55 -> 22.6 (ROUND_HALF_UP); 2.05+3.00 = 5.05 -> 5.1
    assert day_view["daily_totals"] == {
        "calories": "300.3",
        "protein": "0.3",
        "carbohydrates": "22.6",
        "fats": "5.1",
    }

    # Deleting Snacks entry removes it from daily totals
    snack_entry_id = snacks["entries"][0]["id"]
    client.delete(
        f"/api/v1/nutrition/meals/{snacks['id']}/entries/{snack_entry_id}",
        headers=headers_a,
    )
    after_delete = client.get(
        "/api/v1/nutrition/meals?meal_date=2026-12-01",
        headers=headers_a,
    ).json()
    assert after_delete["daily_totals"] == {
        "calories": "200.2",
        "protein": "0.2",
        "carbohydrates": "10.2",
        "fats": "3.0",
    }


def test_meal_creation_rolls_back_atomically_on_entry_failure(
    client: TestClient,
    db_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    TestingSession, user_a_id, _ = db_factory
    headers = _headers(user_a_id)

    original_commit = Session.commit

    def _fail_commit(self: Session) -> None:
        raise IntegrityError("INSERT INTO meal_entries", {}, Exception("simulated failure"))

    monkeypatch.setattr(Session, "commit", _fail_commit)
    resp = client.post(
        "/api/v1/nutrition/meals",
        json={
            "category": "Breakfast",
            "meal_date": "2026-12-01",
            "entries": [
                {
                    "food_name": "Eggs",
                    "quantity": "2",
                    "quantity_unit": "piece",
                    "calories": "140",
                    "protein": "12",
                    "carbohydrates": "1",
                    "fats": "10",
                }
            ],
        },
        headers=headers,
    )
    monkeypatch.setattr(Session, "commit", original_commit)

    assert resp.status_code == 409
    with TestingSession() as db:
        assert db.scalars(select(Meal)).all() == []
        assert db.scalars(select(MealEntry)).all() == []


def test_database_error_rolls_back_and_returns_safe_503(db_factory) -> None:
    _, user_a_id, _ = db_factory
    app = create_app()
    rollback_called = False

    class _FailingSession:
        def get(self, model, key):
            if model is User and key == user_a_id:
                return User(id=user_a_id, display_name="Arnav")
            return None

        def scalars(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("postgresql://secret:pw@db/evolv"))

        def rollback(self) -> None:
            nonlocal rollback_called
            rollback_called = True

    def _override_db():
        yield _FailingSession()

    app.dependency_overrides[get_db] = _override_db
    with TestClient(app) as failing_client:
        resp = failing_client.get(
            "/api/v1/nutrition/meals?meal_date=2026-12-01",
            headers=_headers(user_a_id),
        )

    assert resp.status_code == 503
    assert resp.json() == {"detail": "Database is currently unavailable."}
    assert "secret" not in resp.text
    assert rollback_called is True
