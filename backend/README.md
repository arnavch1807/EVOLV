# EVOLV Backend (FastAPI + SQLAlchemy + PostgreSQL)

Initial backend foundation for the EVOLV fitness platform.

## Prerequisites

- **Python**: 3.12+ (developed and verified on Python 3.14.6)
- **PostgreSQL**: Local PostgreSQL 16+ server (required for `/api/v1/health/ready` and upcoming database milestones)

## Setup (Windows PowerShell)

1. Navigate to the backend directory:

```powershell
cd backend
```

2. Create and activate a virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

3. Install dependencies:

```powershell
pip install -r requirements.txt
```

4. Create your local `.env` file from `.env.example` (never commit `.env`):

```powershell
Copy-Item .env.example .env
```

Update `DATABASE_URL` in `.env` with your local PostgreSQL username, password, host, port, and database name.

## PostgreSQL Setup

Ensure PostgreSQL is running locally and create the `evolv` database (for example, using `psql`):

```powershell
psql -U postgres -c "CREATE DATABASE evolv;"
```

## Running the Development Server

From `backend/` with `.venv` activated:

```powershell
uvicorn app.main:app --reload --port 8000
```

Interactive API documentation will be available at:
- Swagger UI: `http://localhost:8000/docs`
- OpenAPI JSON: `http://localhost:8000/openapi.json`

## Health Endpoints

- **Liveness** (`GET http://localhost:8000/api/v1/health/live`): Confirms the FastAPI process is running (returns `200 OK` without requiring a database connection).
- **Readiness** (`GET http://localhost:8000/api/v1/health/ready`): Executes `SELECT 1` against PostgreSQL (returns `200 OK` when connected, or `503 Service Unavailable` when unavailable).

## Running Tests

From `backend/` with `.venv` activated:

```powershell
pytest
```

Note: Endpoint tests use FastAPI dependency overrides to test both healthy and failing database states without requiring a live PostgreSQL server. Model tests (`tests/test_models.py`) run against an isolated in-memory SQLite database with `PRAGMA foreign_keys=ON` enabled so constraints, relationships, and cascades can be verified locally without PostgreSQL.

## Database Architecture & Domain Models

All ORM models live under `app/models/` and share `Base` from `app/database.py`:

- **`users`** (`User`): Ownership boundary for user-specific workouts, meals, nutrition targets, and XP ledger entries. Uses a UUID primary key and an optional unique `email`.
- **`exercises`** (`Exercise`): Reusable exercise catalogue keyed by stable slug IDs (e.g., `chest-barbell-bench`) matching the frontend catalogue.
- **`workout_sessions`** (`WorkoutSession`): Training sessions (`active`, `completed`, `cancelled`) owned by a user, ordered by `WorkoutExercise.position`.
- **`workout_exercises`** (`WorkoutExercise`): Joins a `WorkoutSession` to an optional `Exercise` (`ON DELETE SET NULL`) and stores immutable snapshot fields (`exercise_name_snapshot`, `muscle_group_snapshot`, `is_bodyweight_snapshot`) so historical workouts survive catalogue changes.
- **`workout_sets`** (`WorkoutSet`): Individual sets (`set_number`, `repetitions`, nullable `weight` `Numeric(7, 2)` for bodyweight exercises, `is_completed`).
- **`meals`** (`Meal`): One meal bucket per `(user_id, meal_date, category)` (`uq_meals_user_date_category`) where `meal_date` is the user's local calendar `DATE` and `logged_at` is the UTC `TIMESTAMPTZ` timestamp.
- **`meal_entries`** (`MealEntry`): Individual food items inside a `Meal` with exact logged quantity, unit (`g`, `ml`, `serving`, `piece`), calories, and macronutrients.
- **`nutrition_targets`** (`NutritionTarget`): Optional 1:1 daily calorie and macronutrient targets per user.
- **`xp_ledger`** (`XPLedger`): Append-only XP reward ledger with `UNIQUE(user_id, event_key)` (`uq_xp_ledger_user_event_key`) to prevent duplicate rewards.

### Key Schema Decisions

- **UUID Primary Keys**: User-owned and transactional records use UUIDs (`Uuid(as_uuid=True)`) so IDs are collision-free, non-enumerable, and compatible with migrating client-generated `localStorage` records. Catalogue `exercises` keep `String(64)` slug IDs.
- **XP Ledger Independence**: `xp_ledger.source_id` is a plain string with **no foreign key** to `workout_sessions` or `meals`. Deleting a workout or meal never deletes or revokes previously earned XP.
- **`meal_date` vs `logged_at`**: `meal_date` (`DATE`) represents the calendar day shown in the Nutrition UI regardless of user timezone, while `logged_at` (`TIMESTAMPTZ`) records the exact UTC instant the meal was logged.

## Database Migrations (Alembic)

Schema changes are managed exclusively by Alembic (`alembic.ini`, `alembic/env.py`, `alembic/versions/`). `DATABASE_URL` is loaded dynamically from `app.config.get_settings()` (never hardcoded in `alembic.ini`).

From `backend/` with `.venv` activated:

```powershell
# Apply all migrations to PostgreSQL
alembic upgrade head

# Roll back the initial migration
alembic downgrade base

# Preview generated PostgreSQL DDL without a live database connection
alembic upgrade head --sql
```

## Exercise Catalogue Seeding

The initial 26 exercises across 7 muscle groups (`Chest`, `Back`, `Shoulders`, `Biceps`, `Triceps`, `Legs`, `Core`) mirror `frontend/src/data/exercises.ts` and preserve every frontend slug ID (`chest-barbell-bench`, `back-pull-up`, etc.) and `is_bodyweight` flag.

From `backend/` with `.venv` activated (after `alembic upgrade head`):

```powershell
# Idempotent seed: inserts missing exercises, preserves manual edits to existing rows
python -m app.seeds.exercises

# Optional: overwrite existing seeded rows to match canonical definitions
python -m app.seeds.exercises --update-existing
```

To introduce new default catalogue entries, append `ExerciseSeedItem(...)` entries to `INITIAL_EXERCISES` in `app/seeds/exercises.py` (matching the `MuscleGroup` values) and re-run `python -m app.seeds.exercises`. Re-running never duplicates rows or deletes user-related records.

## Exercise Catalogue REST API

The Exercise Catalogue API is read-only and backed by SQLAlchemy queries against `exercises`.

### Endpoints

- **`GET /api/v1/exercises`** — List catalogue exercises with deterministic ordering (`muscle_group`, `name`, `id`).
  - Query parameters:
    - `muscle_group` (optional): `Chest`, `Back`, `Shoulders`, `Biceps`, `Triceps`, `Legs`, `Core`
    - `search` (optional, max 100 chars): Case-insensitive substring search on `name` (SQL `LIKE` wildcards escaped)
    - `limit` (optional, default `50`, `1..100`)
    - `offset` (optional, default `0`, `>= 0`)
- **`GET /api/v1/exercises/{exercise_id}`** — Retrieve a single exercise by its slug ID.

### Example Requests & Responses

List Chest exercises matching `press`:

```powershell
Invoke-RestMethod "http://localhost:8000/api/v1/exercises?muscle_group=Chest&search=press"
```

```json
{
  "items": [
    {
      "id": "chest-barbell-bench",
      "name": "Barbell Bench Press",
      "muscle_group": "Chest",
      "is_bodyweight": false
    },
    {
      "id": "chest-incline-db",
      "name": "Incline Dumbbell Press",
      "muscle_group": "Chest",
      "is_bodyweight": false
    }
  ],
  "total": 2,
  "limit": 50,
  "offset": 0
}
```

Retrieve one exercise (`GET /api/v1/exercises/chest-push-up`):

```json
{
  "id": "chest-push-up",
  "name": "Push-Up",
  "muscle_group": "Chest",
  "is_bodyweight": true
}
```

### Error Responses

- `404 Not Found`: Unknown `exercise_id` (`{"detail": "Exercise '<id>' was not found."}`).
- `422 Unprocessable Entity`: Invalid `muscle_group`, `limit`, or `offset` query parameter.
- `503 Service Unavailable`: Database error (`{"detail": "Database is currently unavailable."}` — no SQL or credentials exposed).
