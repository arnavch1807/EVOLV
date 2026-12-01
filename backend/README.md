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

Note: Endpoint tests use FastAPI dependency overrides to test both healthy and failing database states without requiring a live PostgreSQL server.
