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
# Run the fast SQLite unit & API regression suite
pytest -v -m "not postgres"

# Preview generated PostgreSQL DDL without a live database
alembic upgrade head --sql
```

### PostgreSQL Integration Tests

Real PostgreSQL 16 integration, migration, concurrency, constraint, and timezone-analytics tests live in `tests/test_postgres_integration.py` (marked with `@pytest.mark.postgres`).

When `EVOLV_PG_TEST_URL` is set to a disposable PostgreSQL test database:

```powershell
$env:EVOLV_PG_TEST_URL = "postgresql+psycopg://evolv_test:evolv_test_password@localhost:5432/evolv_test"
$env:DATABASE_URL = $env:EVOLV_PG_TEST_URL
alembic upgrade head
pytest -v -m postgres
```

- **Local runs without `EVOLV_PG_TEST_URL`**: `@pytest.mark.postgres` tests skip cleanly so local SQLite development remains fast.
- **CI runs (`.github/workflows/backend-ci.yml`)**: Spins up a disposable PostgreSQL 16 service container, runs `pytest -v -m "not postgres"`, runs `alembic upgrade head`, and runs `pytest -v -m postgres` (which fails loudly if `EVOLV_PG_TEST_URL` is missing or any test fails).
- **SQLite vs PostgreSQL differences**: SQLite tests use `Base.metadata.create_all()` in memory, whereas PostgreSQL integration tests verify the real Alembic migration chain (`0001`–`0003`, including partial unique index `uq_workout_sessions_one_active_per_user`), `Numeric` precision, `TIMESTAMPTZ` UTC normalization, `ON DELETE SET NULL`, `SAVEPOINT` recovery, and concurrent multi-session transactions (`ThreadPoolExecutor`).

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

## Workout Management REST API

The Workout Management API (`/api/v1/workouts`) provides database-backed session tracking, exercise snapshots, set-level logging, completion validation, cancellation, and paginated history.

### Development Ownership Header (`X-Dev-User-Id`)

Authentication is not implemented yet. In `development` and `test` environments, every `/api/v1/workouts` request must include an explicit `X-Dev-User-Id: <user-uuid>` header identifying an existing `users` record. Production mode rejects unauthenticated requests with `501 Not Implemented` rather than exposing a shared default user. All queries enforce `user_id` ownership and return `404` for inaccessible IDs.

### Workout State Lifecycle & Completion Rules

- `active` → `completed` (via `POST /api/v1/workouts/{workout_id}/complete`) or `cancelled` (via `POST /api/v1/workouts/{workout_id}/cancel`).
- Only **one** `active` session per user is permitted at a time (`409 Conflict` otherwise).
- `completed` and `cancelled` sessions are immutable (`409 Conflict` on edits or repeated completion/cancellation).
- Completion requires: at least 1 exercise, at least 1 completed set (`is_completed=true`), and `repetitions >= 1` on every completed set (`400 Bad Request` otherwise).

### Endpoints

- `POST /api/v1/workouts` — Start a new active workout (`201 Created`)
- `GET /api/v1/workouts/active` — Get the current active workout or `{"active_workout": null}` (`200 OK`)
- `GET /api/v1/workouts` — Paginated completed workout history ordered newest-first (`limit`, `offset`, optional `start_date`, `end_date`) (`200 OK`)
- `GET /api/v1/workouts/{workout_id}` — Get full workout details with ordered exercises and sets (`200 OK`)
- `POST /api/v1/workouts/{workout_id}/exercises` — Add a catalogue exercise to an active workout (`201 Created`)
- `DELETE /api/v1/workouts/{workout_id}/exercises/{workout_exercise_id}` — Remove an exercise and re-index positions (`204 No Content`)
- `POST /api/v1/workouts/{workout_id}/exercises/{workout_exercise_id}/sets` — Append a set (`weight: null` supported for bodyweight) (`201 Created`)
- `PATCH /api/v1/workouts/{workout_id}/exercises/{workout_exercise_id}/sets/{set_id}` — Partially update repetitions, weight, or completion (`200 OK`)
- `DELETE /api/v1/workouts/{workout_id}/exercises/{workout_exercise_id}/sets/{set_id}` — Delete a set and renumber remaining sets (`204 No Content`)
- `POST /api/v1/workouts/{workout_id}/complete` — Validate and complete an active workout (`200 OK`)
- `POST /api/v1/workouts/{workout_id}/cancel` — Cancel an active workout (`200 OK`)

### Example Windows PowerShell Requests

```powershell
$headers = @{ "X-Dev-User-Id" = "<your-user-uuid>" }

# Start a workout
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/v1/workouts" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"title": "Push Day"}'

# Add an exercise
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/v1/workouts/<workout_id>/exercises" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"exercise_id": "chest-barbell-bench"}'

# Add a set
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/v1/workouts/<workout_id>/exercises/<workout_exercise_id>/sets" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"repetitions": 10, "weight": 80.0, "is_completed": true}'
```

### Error Responses & PostgreSQL Status

- `400`: Business validation failure (e.g., completing with 0 exercises/sets) or invalid header UUID / date range.
- `401`: Missing or unknown `X-Dev-User-Id` in development mode.
- `404`: Missing or unowned workout, workout exercise, set, or catalogue exercise.
- `409`: State conflict (second active workout, duplicate exercise in workout, mutating completed/cancelled workout).
- `422`: Request body or query parameter schema validation failure.
- `503`: Database unavailable (safe error message, transaction rolled back).

**PostgreSQL Verification Status**: PostgreSQL is not installed or running in the current Windows development environment (`C:\Program Files\PostgreSQL` absent, `psql` unavailable, port `5432` closed). All automated backend tests currently verify behavior against SQLite (`StaticPool` + `PRAGMA foreign_keys=ON`) and Alembic offline PostgreSQL DDL (`--sql`). Live PostgreSQL execution should be run once PostgreSQL is installed locally.

## Nutrition Management REST API

The Nutrition Management API (`/api/v1/nutrition`) manages daily meals, food entries, server-calculated daily nutrition totals, and per-user daily calorie/macronutrient targets.

All `/api/v1/nutrition` endpoints require the same explicit `X-Dev-User-Id: <user-uuid>` header in `development`/`test` environments (`501` in `production`).

### Endpoints

- **`POST /api/v1/nutrition/meals`** — Atomically create a meal (with optional initial `entries`) for `(user_id, meal_date, category)`. Returns `409 Conflict` if a meal already exists for that category and date.
- **`GET /api/v1/nutrition/meals?meal_date=YYYY-MM-DD`** — Return all meals (in `Breakfast`, `Lunch`, `Dinner`, `Snacks` order) and server-computed `daily_totals` for the requested date (defaults to today if `meal_date` is omitted).
- **`GET /api/v1/nutrition/meals/{meal_id}`** — Retrieve one owned meal and its entries (`404` if missing or unowned).
- **`PATCH /api/v1/nutrition/meals/{meal_id}`** — Partially update `category`, `meal_date`, or `notes` (distinguishes omitted fields from explicit `null`).
- **`DELETE /api/v1/nutrition/meals/{meal_id}`** — Delete an owned meal and cascade-delete its entries (`204 No Content`).
- **`POST /api/v1/nutrition/meals/{meal_id}/entries`** — Add a food entry (`201 Created`).
- **`PATCH /api/v1/nutrition/meals/{meal_id}/entries/{entry_id}`** — Partially update an owned food entry (`200 OK`).
- **`DELETE /api/v1/nutrition/meals/{meal_id}/entries/{entry_id}`** — Delete an owned food entry (`204 No Content`).
- **`GET /api/v1/nutrition/targets`** — Return the user's daily nutrition targets (`has_targets: false` with `null` fields when unconfigured).
- **`PUT /api/v1/nutrition/targets`** — Create or update the user's single `nutrition_targets` row (`200 OK`).

### Example Windows PowerShell Request & Response

```powershell
$headers = @{ "X-Dev-User-Id" = "<your-user-uuid>" }

# Log Breakfast with one food entry
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/v1/nutrition/meals" `
  -Headers $headers -ContentType "application/json" `
  -Body '{
    "category": "Breakfast",
    "meal_date": "2026-12-01",
    "entries": [
      {
        "food_name": "Rolled Oats",
        "quantity": 80.0,
        "quantity_unit": "g",
        "calories": 304.0,
        "protein": 10.4,
        "carbohydrates": 54.0,
        "fats": 5.2
      }
    ]
  }'
```

```json
{
  "meal_date": "2026-12-01",
  "meals": [
    {
      "id": "<meal-uuid>",
      "category": "Breakfast",
      "meal_date": "2026-12-01",
      "logged_at": "2026-12-01T10:15:00Z",
      "notes": null,
      "entries": [
        {
          "id": "<entry-uuid>",
          "meal_id": "<meal-uuid>",
          "food_name": "Rolled Oats",
          "quantity": "80.00",
          "quantity_unit": "g",
          "calories": "304.00",
          "protein": "10.40",
          "carbohydrates": "54.00",
          "fats": "5.20",
          "notes": null
        }
      ],
      "totals": {
        "calories": "304.0",
        "protein": "10.4",
        "carbohydrates": "54.0",
        "fats": "5.2"
      }
    }
  ],
  "daily_totals": {
    "calories": "304.0",
    "protein": "10.4",
    "carbohydrates": "54.0",
    "fats": "5.2"
  }
}
```

### Error Responses

- `401` / `400`: Missing, unknown, or invalid `X-Dev-User-Id` header.
- `404`: Missing or unowned meal or food entry.
- `409`: Duplicate `(user_id, meal_date, category)` meal conflict.
- `422`: Validation failure (invalid category/unit/date, negative numbers, or >2 decimal places).
- `503`: Database unavailable (transaction rolled back cleanly).

## XP Engine & Progression Ledger API

The XP Engine (`/api/v1/xp`) maintains an immutable, append-only `xp_ledger` as the single authoritative source of truth for earned XP and user level progression.

### Reward Rules & Idempotency

- **Workout completion**: `+10 XP` when a workout transitions from `active` to `completed` (`event_key`: `workout:<workout_id>`). Committed atomically with the workout completion.
- **Meal logging**: `+2 XP` when a meal in a category (`Breakfast`, `Lunch`, `Dinner`, `Snacks`) first becomes non-empty on a given `meal_date`, capped at `8 XP` per day (`event_key`: `meal:<YYYY-MM-DD>:<category>`). Deleting and recreating a meal does not re-award XP.
- **Uniqueness & immutability**: Protected by `UNIQUE(user_id, event_key)` (`uq_xp_ledger_user_event_key`) using SQLAlchemy SAVEPOINTs (`begin_nested()`). Deleting workouts or meals never revokes earned XP.
- **Level progression**: Unbounded formula `required_xp(L) = 100 * (L - 1) + 25 * (L - 1) * (L - 2) / 2` (Level 1 = `0`, Level 2 = `100`, Level 3 = `225`, Level 4 = `375`, Level 5 = `550`, Level 6 = `750`, ...).

### Endpoints (Read-Only)

- **`GET /api/v1/xp/summary`** — Return `total_xp`, `current_level`, `current_level_xp`, `next_level_xp`, `xp_into_current_level`, `xp_remaining`, and `progress_percentage`.
- **`GET /api/v1/xp/ledger?limit=20&offset=0`** — Return paginated `xp_ledger` events ordered newest-first with deterministic UUID tie-breaking (`limit` `1..100`, `offset` `>= 0`).

## Dashboard & Progress Analytics REST API

Read-only, user-scoped aggregation endpoints derived directly from persisted workouts, nutrition entries, targets, and the XP ledger.

### Endpoints

- **`GET /api/v1/dashboard/summary?date=YYYY-MM-DD&tz=UTC&activity_limit=10`** — Consolidated dashboard overview: `xp` summary, `workout_overview` (completed workouts only), `nutrition_overview` (today's totals, targets, and null-safe completion percentages), 7-day `workout_trend`, 7-day `nutrition_trend`, and `recent_activity` from `xp_ledger`.
- **`GET /api/v1/progress/workouts?start_date=...&end_date=...&interval=day&tz=UTC`** — Completed workout counts, durations, completed sets, `total_volume_kg`, and continuous zero-filled `day` or `week` series. Volume counts only completed weighted sets (`is_completed = true AND weight IS NOT NULL`).
- **`GET /api/v1/progress/nutrition?start_date=...&end_date=...&interval=day`** — Persisted daily/weekly macro totals, logged-day averages, target compliance counts, and continuous zero-filled `series`.
- **`GET /api/v1/progress/overview?start_date=...&end_date=...&tz=UTC`** — Combined overview reusing XP, workout, and nutrition analytics.

### Date & Timezone Semantics

- **Workouts**: `WorkoutSession.completed_at` is stored in UTC and converted to the caller's IANA `tz` (default `UTC`) using half-open UTC bounds `[start_utc, end_exclusive_utc)` so local day boundaries never suffer off-by-one errors.
- **Nutrition**: `Meal.meal_date` is already a local calendar `DATE` and is filtered inclusively (`start_date <= meal_date <= end_date`) without UTC conversion.
- Date ranges default to the last 30 days and are capped at 366 days (`400` if `end_date < start_date` or range > 366 days; `422` for invalid `tz`).
