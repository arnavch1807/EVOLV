# EVOLV — Production Operations Runbook & Hosting Guide

## 1. Required Infrastructure Dependencies
- **PostgreSQL 16+** (managed service with TLS enabled and automated daily snapshots + PITR).
- **Redis 7+** (required in `APP_ENV=production` for shared multi-worker sliding-window auth rate limiting; fail-closed `503` on outage).
- **HTTPS Reverse Proxy / TLS Termination** (required for `HttpOnly; Secure` refresh cookies).

## 2. Environment Variables

### Backend (`backend/.env.example`)
- **Required in Production**:
  - `APP_ENV=production`
  - `DATABASE_URL=postgresql+psycopg://<user>:<password>@<host>:5432/<db>?sslmode=require` (default dev localhost URL is rejected at startup)
  - `AUTH_JWT_SECRET=<>=48-char random secret>` (`secrets.token_urlsafe(48)`)
  - `CORS_ORIGINS=https://app.yourdomain.com` (comma-separated exact origins; `*` is rejected)
  - `RATE_LIMIT_BACKEND=redis`
  - `REDIS_URL=rediss://:<password>@<host>:6379/0`
- **Operational Tuning & Security**:
  - `DEBUG=false`, `EXPOSE_API_DOCS=false`
  - `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10`, `DB_POOL_RECYCLE_SECONDS=1800`
  - `AUTH_COOKIE_SAMESITE=lax` (use `none` + `Secure` only if frontend & API are on different top-level domains)
  - `AUTH_COOKIE_DOMAIN=` (leave empty for host-only cookie unless sharing subdomains)
  - `RATE_LIMIT_FAIL_CLOSED=true`
  - `AUTH_TRUST_PROXY_HEADERS=true` (only behind a trusted reverse proxy that strips/overwrites client `X-Forwarded-For`)

### Frontend (`frontend/.env.example`)
- `VITE_API_BASE_URL=https://api.yourdomain.com/api/v1` (baked into Vite production build; never put secrets in `VITE_*` variables).
- Never set `VITE_DEV_USER_ID` in production.

## 3. Connection Pool Sizing
Total max PostgreSQL connections per backend replica = `workers * (DB_POOL_SIZE + DB_MAX_OVERFLOW)`.  
Example: `2` Uvicorn workers * `(5 + 10)` = `30` max connections. Size `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` and worker count comfortably below your managed PostgreSQL `max_connections` (reserving headroom for migrations, monitoring, and admin tasks).

## 4. Initial Deployment & Release Checklist
1. Provision managed PostgreSQL 16+ and Redis 7+.
2. Set all required production environment variables in the hosting provider's secret manager.
3. **Run database migrations once as a pre-deploy step (never inside per-worker startup)**:
   ```bash
   alembic upgrade head
   python -m app.seeds.exercises
   ```
4. Build and deploy backend container (`exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}`).
5. Build frontend with `VITE_API_BASE_URL=https://api.yourdomain.com/api/v1` and deploy static bundle / Nginx container.
6. Verify `GET /api/v1/health/live` -> `200` and `GET /api/v1/health/ready` -> `200` (`database: connected`, `redis: connected`).

## 5. Health Checks & Structured Logs
- **`GET /api/v1/health/live`**: Process liveness (`200 OK`). Does not fail on transient DB/Redis outages.
- **`GET /api/v1/health/ready`**: Readiness (`200 OK` or `503 Service Unavailable`). Checks PostgreSQL `SELECT 1` and Redis `PING` without exposing credentials or stack traces.
- **Logging**: JSON lines to `stdout` containing `timestamp`, `level`, `logger`, `request_id` (`X-Request-ID`), and safe `method path -> status (duration_ms)`. Passwords, cookies, JWTs, and `Authorization` headers are never logged.

## 6. Backup & Restoration Procedure
- Enable automated daily snapshots + Point-in-Time Recovery (PITR) on the managed PostgreSQL provider.
- **Verification rule**: A backup is not proven until restoration is tested. Periodically restore the latest snapshot into a disposable staging database, run `alembic current`, and execute a read-only smoke query (`SELECT COUNT(*) FROM users;`).
- **Provider dependency**: Automated snapshot retention and PITR must be configured in your chosen cloud provider console (not provided by application code).

## 7. Secret Rotation Guidance
- **`AUTH_JWT_SECRET`**: Rotating invalidates active short-lived access tokens (15m max); users seamlessly obtain new tokens on their next `POST /api/v1/auth/refresh` using their existing `HttpOnly` refresh cookie.
- **Database / Redis credentials**: Provision new credentials or secondary user, update secret manager, roll backend deployment, verify `/api/v1/health/ready`, then revoke old credentials.

## 8. Common Operational Failures & Safe Rollback
- **`/health/ready` 503 (`database: disconnected`)**: Check managed DB status, firewall/security group, `DATABASE_URL` TLS params, and connection saturation.
- **`/health/ready` 503 (`redis: disconnected`) or auth `503`**: Rate limiter is failing closed (`RATE_LIMIT_FAIL_CLOSED=true`). Restore Redis connectivity before traffic resumes.
- **Safe Application Rollback**:
  - Roll back the container image/release to the previous verified tag.
  - **Do NOT automatically run `alembic downgrade` during application rollback**, as schema downgrades can drop columns or lose recent data. Keep backward-compatible migrations forward-only whenever possible, or restore from a pre-deploy PITR snapshot if a schema change must be undone.

## 9. Deployment Target Comparison & Recommendation

| Component | Recommended (Early-Stage) | Alternative A (Self-Managed VPS) | Alternative B (Full Cloud / AWS) |
| :--- | :--- | :--- | :--- |
| **FastAPI + Docker** | Railway / Render / Fly.io | DigitalOcean Droplet + Caddy | AWS ECS Fargate + ALB |
| **PostgreSQL 16** | Managed Postgres (Neon / Supabase / Render) | Self-hosted Postgres on VPS | Amazon RDS for PostgreSQL |
| **Redis 7** | Upstash Redis / Managed Redis | Local Redis container on VPS | Amazon ElastiCache |
| **Frontend (Vite SPA)** | Cloudflare Pages / Vercel | Nginx container on VPS | CloudFront + S3 |
| **HTTPS & Backups** | Automatic TLS + Provider PITR | Certbot + custom `pg_dump` cron | ACM + RDS automated PITR |
| **Ops Complexity** | Low (fastest time to safe launch) | High (OS patching, TLS, backups) | Medium-High (IAM, VPC, IaC) |

**Recommendation**: Deploy the **Frontend** on **Cloudflare Pages** (or Vercel) with custom domain + automatic HTTPS, the **FastAPI backend** container on **Render** (or Railway/Fly.io), **Managed PostgreSQL 16** (with PITR enabled), and **Managed Redis** (Upstash / provider Redis). All provider accounts, DNS records, and secrets require explicit owner setup in the next deployment milestone.
