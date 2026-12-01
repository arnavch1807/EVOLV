# EVOLV — Authentication & Multi-User Identity Architecture

**Status:** Proposed Architecture Specification (Milestone 13A — Design Only)  
**Target Stack:** React 19 + TypeScript + Vite | FastAPI + SQLAlchemy 2.1 + Alembic | PostgreSQL 16  
**Scope:** Essential v1 email/password authentication, multi-session refresh rotation, centralized user isolation, and safe transition from `X-Dev-User-Id`.

---

## 1. Existing Architecture Assessment

### Backend Identity & Isolation Baseline
- **User Model ([`backend/app/models/user.py`](../../backend/app/models/user.py))**:
  - `users` table uses `id: uuid.UUID` (`Uuid(as_uuid=True)`, primary key), `display_name: str` (`String(60)`, non-null), and `email: str | None` (`String(255)`, nullable, `unique=True`).
  - All user-owned tables (`workout_sessions`, `meals`, `nutrition_targets`, `xp_ledger`, `legacy_migration_records`) reference `users.id` with `ON DELETE CASCADE`.
  - **Gap:** `email` is currently nullable and case-sensitive at the database level (`unique=True` without lowercase normalization), and there are no credential, account-status, or session/refresh-token tables.
- **Centralized Dependency ([`backend/app/dependencies.py`](../../backend/app/dependencies.py))**:
  - `get_current_user` is already the single identity dependency injected into all 6 user-scoped routers:
    - `workouts` (`backend/app/routers/workouts.py`)
    - `nutrition` (`backend/app/routers/nutrition.py`)
    - `xp` (`backend/app/routers/xp.py`)
    - `dashboard` (`backend/app/routers/dashboard.py`)
    - `progress` (`backend/app/routers/progress.py`)
    - `migrations` (`backend/app/routers/migrations.py`)
  - Public/shared routers (`health`, `exercises`) intentionally do not depend on `get_current_user`.
  - When `APP_ENV == "production"`, `get_current_user` currently rejects all requests with `501 Not Implemented`. In `development`/`test`, it requires `X-Dev-User-Id` and looks up `User` by UUID.
- **CORS & App Configuration ([`backend/app/main.py`](../../backend/app/main.py), [`backend/app/config.py`](../../backend/app/config.py))**:
  - `CORSMiddleware` currently sets `allow_credentials=False` and `allow_headers=["*"]`. Cookie-based refresh requires `allow_credentials=True`, explicit `allow_origins` (never `*`), and explicit allowed headers.
  - `Settings` does not yet define signing keys, token TTLs, or cookie flags.
- **Development Seeding ([`backend/app/seeds/dev_user.py`](../../backend/app/seeds/dev_user.py))**:
  - `ensure_dev_user()` provisions `11111111-1111-4111-8111-111111111111` (`arnav.dev@evolv.local`) in non-production environments.

### Frontend Identity & API Baseline
- **API Client ([`frontend/src/services/apiClient.ts`](../../frontend/src/services/apiClient.ts))**:
  - `apiRequest<T>` is the single HTTP transport used across all API modules. In dev mode, it attaches `X-Dev-User-Id` from `VITE_DEV_USER_ID`. It does not yet send `credentials: 'include'`, `Authorization: Bearer ...`, or perform silent `401` refresh-and-retry.
- **Routing & Shell ([`frontend/src/App.tsx`](../../frontend/src/App.tsx))**:
  - Client-side navigation uses `window.history.pushState` / `popstate` over 5 routes (`dashboard`, `workouts`, `nutrition`, `progress`, `profile`) wrapped in `FeedbackProvider` and `AppShell`.
- **Profile & Local Storage ([`frontend/src/pages/ProfilePage.tsx`](../../frontend/src/pages/ProfilePage.tsx))**:
  - Displays authoritative XP progression, XP ledger, and `LegacyMigrationSection`. Legacy browser data (`evolv_workout_history_v1`, nutrition, targets, `evolv_xp_ledger_v1`) remains in `localStorage`.

---

## 2. Threat Model

| Threat | Vector | Mitigation |
| :--- | :--- | :--- |
| **Credential Stuffing / Brute Force** | Automated login attempts against `/auth/login` | Per-IP + per-normalized-email rate limiting; Argon2id memory-hard hashing; constant-time dummy verification for unknown emails. |
| **Account Enumeration** | Distinct error messages or timing on `/auth/login` or `/auth/register` | Generic `401` ("Invalid email or password.") on login; constant-time dummy Argon2id verify when email is missing. On registration, generic `409` or generic confirmation (in v1 without email verification, `409` is acceptable if rate-limited, or documented trade-off). |
| **XSS Token Theft** | Malicious script reading `localStorage` / `sessionStorage` | **Never** store passwords or refresh tokens in Web Storage. Refresh token lives strictly in `HttpOnly; Secure; SameSite=Lax` cookie; short-lived access token lives only in React memory. |
| **Refresh-Token Replay** | Stolen refresh token used after legitimate rotation | Store SHA-256 hash of opaque refresh token + `token_family_id` + `replaced_by_id`/`revoked_at`. Reusing a rotated/revoked token revokes the entire session family immediately (`401`). |
| **CSRF on Cookie Endpoints** | Cross-site `POST /auth/refresh` or `/auth/logout` | `SameSite=Lax` cookie + `Path=/api/v1/auth` scoping + custom `X-Requested-With: EVOLV-SPA` header (or double-submit CSRF token) verified by backend on cookie-authenticated `POST` endpoints + strict `CORS` origin allowlist. |
| **IDOR / Cross-User Access** | Client supplies another user's `workout_id`, `meal_id`, or `user_id` | Derive `current_user.id` strictly from validated access token (`sub`); scope every service query by `user_id == current_user.id`; remove/ignore `X-Dev-User-Id` in production. |
| **Secret / Hash Leakage** | Returning ORM `User` or `UserSession` directly in responses or logs | Explicit Pydantic response schemas (`AuthUserResponse`, `UserSessionResponse`); never log `Authorization` headers, `Cookie` headers, passwords, or raw tokens. |

---

## 3. Authentication Strategy & Alternatives Considered

### Comparison
1. **Pure JWT (Access + Refresh in `localStorage`)**: Rejected. Any XSS vulnerability permanently compromises long-lived refresh tokens, and server-side individual session revocation is weak without a token blacklist.
2. **Opaque Session Cookie Only (Stateful Cookie on every API call)**: Viable, but couples every API request to a DB session lookup + CSRF validation on every state-changing endpoint (`POST`/`PATCH`/`DELETE` across workouts/nutrition).
3. **Recommended Hybrid: Short-Lived In-Memory JWT Access Token + Rotating Opaque Refresh Token in `HttpOnly` Cookie**:
   - **Access Token**: Stateless JWT (`HS256` in v1 or `EdDSA`/`RS256`, 15-minute TTL, `sub = user.id`, `sid = session.id`, `ver = user.token_version`), held **only in JavaScript memory** (never `localStorage`) and sent via `Authorization: Bearer <token>`.
   - **Refresh Token**: Cryptographically random opaque 256-bit token (`secrets.token_urlsafe(32)`), stored in an `HttpOnly`, `Secure` (in prod/HTTPS), `SameSite=Lax`, `Path=/api/v1/auth` cookie, hashed with SHA-256 in PostgreSQL `user_sessions`.
   - **Why this wins for EVOLV**:
     - Zero refresh-token exposure to JS/XSS.
     - Zero CSRF risk on `Authorization: Bearer` business endpoints (`workouts`, `nutrition`, `progress`, `migrations`).
     - Full multi-device session listing, individual revocation, "revoke all sessions", and instant replay detection via PostgreSQL `user_sessions`.
     - Clean future path for Google OAuth2/OIDC (issues the exact same `UserSession` + JWT pair).

### Cryptographic & Configuration Standards
- **Password Hashing**: **Argon2id** (`argon2-cffi` or `pwdlib[argon2]`), recommended parameters (`time_cost=3`, `memory_cost=65536` KiB, `parallelism=4`).
- **Access Token Signing**: Dedicated `AUTH_JWT_SECRET` env var (>= 32 random bytes, required when `APP_ENV == "production"`, validated in `Settings`).
- **Refresh Token Storage**: Store `token_hash = sha256(raw_token).hexdigest()` (256-bit random input requires no per-token salt, lookup is $O(1)$ indexed).

---

## 4. Database Schema Proposal

### Preserve Existing `users` Rows & UUIDs
All existing `users.id` UUIDs (including seeded dev user `11111111-1111-4111-8111-111111111111` if present) and their foreign-keyed `workout_sessions`, `meals`, `nutrition_targets`, `xp_ledger`, and `legacy_migration_records` MUST remain intact.

### Updates to `users` Table
Add authentication columns via a forward-only Alembic migration (`0004_auth_users_and_sessions`):
- `email`: normalize existing emails to `LOWER(TRIM(email))`; add functional unique index `uq_users_email_lower` on `(lower(email))` (`WHERE email IS NOT NULL` during transition, then enforce `NOT NULL` for all new/registered accounts).
- `password_hash: String(255) | None` (`nullable=True` initially so existing dev/legacy or future Google-only accounts are never broken; required by registration/password-login services).
- `auth_provider: String(32)` (`nullable=False`, default `"local"`, future `"google"`).
- `is_active: bool` (`nullable=False`, default `True`).
- `is_email_verified: bool` (`nullable=False`, default `False` — for future verification).
- `token_version: int` (`nullable=False`, default `1` — bumped on password change or revoke-all for immediate access-token invalidation if needed).
- `last_login_at: datetime | None` (`DateTime(timezone=True)`, `nullable=True`).

### New `user_sessions` Table
| Column | Type | Constraints / Notes |
| :--- | :--- | :--- |
| `id` | `Uuid(as_uuid=True)` | PK (`uuid.uuid4`) |
| `user_id` | `Uuid(as_uuid=True)` | FK -> `users.id` (`ON DELETE CASCADE`), indexed (`ix_user_sessions_user_id`) |
| `token_family_id` | `Uuid(as_uuid=True)` | Not null, indexed (`ix_user_sessions_family_id`) |
| `refresh_token_hash` | `String(64)` | Not null, `UNIQUE` (`uq_user_sessions_token_hash`) |
| `replaced_by_session_id` | `Uuid(as_uuid=True)` | Nullable FK -> `user_sessions.id` (`ON DELETE SET NULL`) |
| `user_agent` | `String(255)` | Nullable (truncated UA for device display; no raw IP/PII unless needed) |
| `expires_at` | `DateTime(timezone=True)` | Not null (e.g., 30 days UTC) |
| `last_used_at` | `DateTime(timezone=True)` | Not null, UTC |
| `revoked_at` | `DateTime(timezone=True)` | Nullable, UTC (`NULL` = active) |
| `created_at` | `DateTime(timezone=True)` | Not null, UTC |

**Rotation & Replay Rule:** When `/auth/refresh` receives a valid `refresh_token_hash`:
- Lock the `user_sessions` row (`SELECT ... FOR UPDATE` on PostgreSQL) inside a transaction.
- If `revoked_at IS NOT NULL` or `replaced_by_session_id IS NOT NULL`: **Replay detected!** Revoke all rows sharing `token_family_id` (`revoked_at = utc_now()`), commit, clear cookie, and return `401`.
- Otherwise, mark current row `revoked_at = utc_now()`, insert a new row in the same `token_family_id`, set `replaced_by_session_id = new_row.id`, commit, and issue a fresh JWT + new refresh cookie.

---

## 5. API Endpoint Contracts (`/api/v1/auth`)

| Method & Path | Auth | Request / Cookie | Response (`2xx`) | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `POST /auth/register` | Public | `{ display_name, email, password }` | `201`: `{ access_token, token_type: "bearer", expires_in, user }` + `Set-Cookie: evolv_refresh` | `400`/`422` validation, `409` email exists, `429` rate limit |
| `POST /auth/login` | Public | `{ email, password }` | `200`: `{ access_token, token_type: "bearer", expires_in, user }` + `Set-Cookie: evolv_refresh` | `401` invalid credentials (generic), `403` inactive user, `429` rate limit |
| `POST /auth/refresh` | Cookie + `X-Requested-With` | `evolv_refresh` cookie | `200`: `{ access_token, token_type: "bearer", expires_in, user }` + rotated `Set-Cookie` | `401` missing/expired/revoked/replayed cookie (clears cookie) |
| `POST /auth/logout` | Cookie + `X-Requested-With` | `evolv_refresh` cookie | `204 No Content` + clears `evolv_refresh` cookie | `204` even if cookie already invalid (idempotent) |
| `GET /auth/me` | Bearer JWT | — | `200`: `{ id, display_name, email, is_email_verified, created_at }` | `401` |
| `GET /auth/sessions` | Bearer JWT | — | `200`: `{ items: [{ id, user_agent, created_at, last_used_at, expires_at, is_current }] }` | `401` |
| `DELETE /auth/sessions/{session_id}` | Bearer JWT | — | `204 No Content` (revokes owned session only) | `401`, `404` if not found or owned by another user |
| `POST /auth/sessions/revoke-all` | Bearer JWT | Optional `{ keep_current: bool }` | `204 No Content` (revokes all active sessions; clears cookie if `!keep_current`) | `401` |

*Never expose `password_hash`, `refresh_token_hash`, or `token_family_id` in any API response.*

---

## 6. Centralized Identity & Multi-User Data Isolation

- **`get_current_user` ([`backend/app/dependencies.py`](../../backend/app/dependencies.py))**:
  - Primary path: Validate `Authorization: Bearer <jwt>` (`HTTPBearer(auto_error=False)`), verify signature/expiry/issuer, confirm `User` exists and `is_active`, and confirm `token_version` matches `user.token_version` (and optional `sid` session is not revoked).
  - **Development Fallback Removal/Isolation**:
    - In `APP_ENV == "production"`: `X-Dev-User-Id` is **never** accepted; missing/invalid Bearer JWT always returns `401 Unauthorized`.
    - In `APP_ENV == "test"` (and optionally `development` behind an explicit `ALLOW_DEV_HEADER_AUTH=false` default flag): only allow `X-Dev-User-Id` when explicitly enabled for legacy unit tests during the transition phase, or migrate test fixtures to `create_authenticated_client(user)` issuing real JWTs.
- **Ownership Enforcement**:
  - Every router (`workouts`, `nutrition`, `xp`, `dashboard`, `progress`, `migrations`) continues to pass `current_user.id` directly into services.
  - Every lookup (`_get_owned_workout`, `_get_owned_meal`, session revocation) filters by `Entity.user_id == current_user.id` and returns `404` (avoiding existence leaks) for cross-user IDs.

---

## 7. Frontend Authentication Experience

### Visual Direction & UX
- Reuse EVOLV's dark graphite surface (`#0b0d0c` / `#131615`), crisp borders, tabular numerals, and restrained lime accent (`#b6f542`).
- Minimal screens with no unnecessary onboarding wizard:
  - **Login View (`/login`)**: Email, password (with show/hide toggle), inline validation, submit loading state, generic error banner, link to Sign Up.
  - **Sign-Up View (`/register`)**: Display name, normalized email, password, password confirmation (validated client-side + server rules), submit loading state, link to Login.
  - **Profile Account Section ([`ProfilePage.tsx`](../../frontend/src/pages/ProfilePage.tsx))**: Display authenticated `display_name` & `email`, active sessions list with "Revoke" per session, "Sign out all devices", and "Log Out".

### Lifecycle Flows (`AuthContext` + `apiClient.ts`)
1. **Initial Load / Page Refresh**: `AuthProvider` renders a clean full-screen EVOLV loading state and calls `POST /auth/refresh` once (`credentials: 'include'`). If `200`, stores `access_token` in memory and renders protected routes; if `401`, redirects cleanly to `/login`.
2. **Access-Token Expiration**: When any `apiRequest` receives `401`, a **single-flight shared refresh promise** runs `POST /auth/refresh` once (preventing concurrent refresh storms from parallel dashboard/chart calls, which would otherwise trigger false replay detection!). On success, retries the original request once with the new Bearer token.
3. **Refresh Failure / Logout**: Clears in-memory token, resets user state, and navigates to `/login`.
4. **Multi-Tab Sync**: Use `BroadcastChannel('evolv_auth')` to notify open tabs on explicit `logout` so all tabs clear in-memory access tokens immediately.

---

## 8. Development-to-Production Transition & Data Migration

1. **No Destructive Resets**: Existing `users` rows keep their UUIDs.
2. **Dev User Compatibility**: `backend/app/seeds/dev_user.py` can optionally set a local dev password (`DEV_USER_PASSWORD` or CLI flag) for `arnav.dev@evolv.local` in `development` only, so local developers can sign in via the real `/login` screen and keep all existing local workouts/nutrition/XP.
3. **Legacy `localStorage` Migration**: `LegacyMigrationSection` remains user-scoped (`POST /api/v1/migrations/legacy/import` authenticated by the logged-in user's JWT). An athlete who creates a real account on a browser with legacy `localStorage` data can import it directly into their authenticated account.

---

## 9. Testing & CI Strategy

- **Unit Tests**: Argon2id hash/verify, JWT sign/verify/expiry, refresh-token SHA-256 hashing, single-use rotation & replay family revocation.
- **API & Security Tests**: Registration, duplicate case-insensitive email (`409`), login + invalid credential generic `401`, protected route `401` without token, IDOR cross-user `404`, CSRF custom-header check on `/auth/refresh` & `/auth/logout`, `APP_ENV=production` rejecting `X-Dev-User-Id`, rate-limiter `429`.
- **PostgreSQL 16 Integration Tests**: Case-insensitive unique email constraint under concurrent registration, `SELECT ... FOR UPDATE` refresh rotation concurrency (only 1 succeeds; replay revokes family), session cascade deletion, migration `0004` upgrade/downgrade.
- **Frontend & Browser QA**: AuthContext single-flight 401 refresh test, form validation, protected route redirects, Playwright desktop + mobile registration -> dashboard -> reload persistence -> logout flow.
- **CI Gates**: Existing SQLite suite + PostgreSQL 16 migration & concurrency suite + frontend Vitest/lint/build + Playwright auth QA must all pass before merging auth milestones.

---

## 10. Implementation Phases (Subsequent Milestones)

- **Milestone 13B — DB & Auth Core**: Add `argon2-cffi` / `PyJWT`, `Settings` auth config, migration `0004` (`users` auth fields + `user_sessions`), password/JWT/session services, unit tests.
- **Milestone 13C — Auth API & Route Protection**: Implement `/api/v1/auth/*` endpoints, rate limiting, CSRF guard, CORS `allow_credentials=True`, switch `get_current_user` to Bearer JWT, update backend test fixtures + PostgreSQL concurrency tests.
- **Milestone 13D — Frontend Auth & Profile Session UI**: Build `AuthContext`, `LoginPage`, `RegisterPage`, single-flight refresh in `apiClient.ts`, `ProfilePage` sessions/logout UI, Vitest + Playwright browser QA.

---

## 11. Risks & Unresolved Deployment Dependencies

- **Secret Provisioning**: Production deployment requires generating and injecting `AUTH_JWT_SECRET` (must fail fast on startup if missing/weak in `APP_ENV=production`).
- **HTTPS & Cookie Domain**: Production requires HTTPS (`Secure` cookie flag) and matching site/subdomain or explicit `SameSite` + CORS origin configuration if frontend and API sit on different domains.
- **Distributed Rate Limiting**: In-memory rate limiting works for single-instance FastAPI; horizontal scaling will later require Redis-backed rate limiting.

---

## 12. Architecture Decision Records (ADRs)

- **ADR-001 (Hybrid Token Storage)**: Short-lived JWT in memory + rotating opaque refresh token in `HttpOnly; SameSite=Lax` cookie, because it mitigates XSS token exfiltration without adding cookie-CSRF overhead to every domain API endpoint.
- **ADR-002 (Argon2id Password Hashing)**: Use Argon2id over bcrypt due to memory-hardness against GPU/ASIC cracking and no 72-byte password truncation limit.
- **ADR-003 (Session Family Replay Detection)**: Track `token_family_id` and `replaced_by_session_id` with PostgreSQL `FOR UPDATE` locking so concurrent/replayed refresh attempts deterministically revoke compromised sessions.
- **ADR-004 (Case-Insensitive Normalized Email)**: Normalize emails via `.strip().lower()` and enforce `uq_users_email_lower` functional index in PostgreSQL so `User@Example.com` and `user@example.com` cannot register duplicate accounts.

---

## 13. Implementation Status (Milestone 13B Complete)

### Implemented in Milestone 13B
- **Migration `0004_auth_users_and_sessions`** (`backend/alembic/versions/0004_auth_users_and_sessions.py`): Adds `password_hash`, `auth_provider`, `is_active`, `is_email_verified`, `token_version`, `last_login_at`, `ck_users_token_version_positive`, `ck_users_email_non_blank`, and `uq_users_email_lower` on `users`, plus `user_sessions`. Online upgrade aborts with `RuntimeError` if empty/whitespace-only emails or case/whitespace-colliding emails exist; otherwise it normalizes existing non-null emails via `LOWER(BTRIM(email))` while preserving all existing UUIDs and NULL emails. *Downgrade limitation:* email whitespace trimming/lowercasing is not reversed on downgrade.
- **Password Service (`backend/app/services/auth/password_service.py`)**: Argon2id (`time_cost=3`, `memory_cost=65536` KiB, `parallelism=4`, `hash_len=32`, `salt_len=16`), `normalize_email`, `needs_rehash`, safe malformed/null hash handling.
- **Token Service (`backend/app/services/auth/token_service.py`)**: Pinned `HS256` JWTs (`sub`, `sid`, `ver`, `iss`, `aud`, `iat`, `exp`, `jti`, 15-minute default TTL), `validate_access_token_claims_against_db` (enforcing `is_active`, `token_version`, unrevoked/unreplaced/unexpired `UserSession`), and 256-bit `secrets.token_urlsafe(32)` + SHA-256 refresh tokens.
- **Session Service (`backend/app/services/auth/session_service.py`)**: `create_session`, `find_session_by_token`, `is_session_active`, `touch_session_last_used`, `revoke_session`, `revoke_all_user_sessions` (bumping `token_version`), and `rotate_refresh_session` (`SELECT ... FOR UPDATE`, active-user check, and `token_family_id` revocation on replay).
- **Security Config (`backend/app/config.py`)**: Production startup validation requiring `AUTH_JWT_SECRET` (>= 32 chars, no dev fallback) and disallowing `AUTH_COOKIE_SECURE=False`. Symmetric `HS256` signing assumes single-key rotation by secret update (rolling key-ID `kid` support is deferred).

### Verification Boundary
- **Verified locally (SQLite)**: All password, JWT, refresh-token, session lifecycle, constraint, and regression checks in `tests/test_auth_foundations.py` and `tests/test_config.py`.
- **Verified via GitHub Actions PostgreSQL 16 CI**: Migration `0004` upgrade/downgrade, email collision/blank-email checks, `uq_users_email_lower`, and concurrent `FOR UPDATE` refresh rotation/replay tests in `tests/test_postgres_integration.py` (cannot run locally without PostgreSQL).

### Implemented in Milestone 13C
- **Auth Endpoints (`backend/app/routers/auth.py`)**: `POST /api/v1/auth/register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`, `GET /sessions`, `DELETE /sessions/{session_id}`, and `POST /sessions/revoke-all`.
- **Auth Service (`backend/app/services/auth/auth_service.py`)**: Constant-time dummy Argon2id verification on unknown-email login, `last_login_at` tracking, `is_email_verified=False` registration policy, and concurrent duplicate-email `IntegrityError -> 409` handling.
- **Cookies, CSRF & CORS (`backend/app/routers/auth.py`, `backend/app/main.py`)**: Centralized `HttpOnly; SameSite=Lax; Path=/api/v1/auth` (`Secure` in production) refresh cookie helpers, `X-Requested-With` + exact `urlparse` `(scheme, netloc)` origin check on `/refresh` and `/logout`, and `allow_credentials=True` with explicit `CORS_ORIGINS`.
- **Identity Enforcement (`backend/app/dependencies.py`)**: `get_current_user_and_session` validates `Authorization: Bearer` JWTs + DB `is_active` / `token_version` / session revocation across all environments, unconditionally rejects `X-Dev-User-Id` with `401` in `production`, and retains explicit `X-Dev-User-Id` fallback only in `development`/`test`.
- **Rate Limiting (`backend/app/services/auth/rate_limiter.py`)**: Configurable sliding-window limiter (`429` + `Retry-After`) on login (IP + email), register (IP), and refresh (IP), ignoring `X-Forwarded-For` unless `AUTH_TRUST_PROXY_HEADERS=True`. *Limitation:* single-process in-memory store; Redis backing is required for multi-worker horizontal scaling.

### Implemented in Milestone 13D
- **Frontend Auth Lifecycle (`frontend/src/contexts/AuthContext.tsx`, `frontend/src/services/apiClient.ts`, `frontend/src/services/api/authApi.ts`)**: Memory-only access JWT storage, StrictMode-safe initial session restoration via `POST /api/v1/auth/refresh` (`HttpOnly` cookie + `credentials: 'include'` + `X-Requested-With: EVOLV-SPA`), single-flight 401 refresh-and-retry for safe/idempotent requests (preventing duplicate writes on non-idempotent POST 401s), and multi-tab logout sync via `BroadcastChannel('evolv_auth')`.
- **Auth UI & Protected Routing (`frontend/src/pages/LoginPage.tsx`, `frontend/src/pages/RegisterPage.tsx`, `frontend/src/components/auth/ProtectedRoute.tsx`, `frontend/src/App.tsx`)**: EVOLV-themed login/registration forms, password visibility toggle, `isSafeInternalPath` return-to protection, and loading gate preventing protected-content flash.
- **Profile Account & Sessions (`frontend/src/components/profile/AccountSessionsSection.tsx`, `frontend/src/pages/ProfilePage.tsx`)**: Displays account metadata (`is_email_verified`), active sessions list (`is_current`), individual session revocation, `Log Out`, and confirmed `Sign Out All Devices`.
- **Browser & Unit Coverage (`frontend/src/services/__tests__/authClient.test.ts`, `frontend/e2e/browserQa.mjs`)**: Vitest tests for token/CSRF/single-flight refresh/open-redirect safety + Playwright real-browser QA covering registration, session restoration on reload, workout/nutrition/dashboard/progress flows, logout, revoke-all, and 360px–1440px responsiveness.

*Note: Email verification delivery, Google OAuth, and password reset remain deferred to future milestones.*

---

## 14. Multi-User Data Isolation & Security Audit (Milestone 14)

- **Audited Scope**: All 6 user-scoped routers (`workouts`, `nutrition`, `xp`, `dashboard`, `progress`, `migrations`), auth/session endpoints (`/api/v1/auth/*`), `get_current_user` / `get_current_user_and_session`, SQLAlchemy service queries (`_get_owned_workout`, `_get_owned_meal`, `dashboard_service`, `progress_service`, `xp_service`, `migration_service`, `session_service`), and frontend protected routing (`ProtectedRoute`, `App.tsx`, `AuthContext`).
- **Findings**: Zero client-supplied `user_id` parameters exist in any router or schema; all domain queries filter by `current_user.id`; nested workout/meal mutations walk ownership chains (`404` on cross-user UUIDs); `X-Dev-User-Id` is ignored when a Bearer JWT is present and unconditionally rejected (`401`) in `production`; logging out unmounts `<ProtectedRoute>` children completely before another user can sign in.
- **Verification**:
  - `backend/tests/test_multi_user_isolation.py` exercises full User A / User B cross-user IDOR attempts (including `X-Dev-User-Id` spoofing alongside Bearer B) across workouts, exercises, sets, meals, entries, nutrition targets, XP, dashboard, progress, legacy migration status, and auth sessions.
  - `backend/tests/test_postgres_integration.py::test_postgres_two_user_isolation_and_sessions` verifies two-user isolation and session revocation under PostgreSQL 16 CI.
  - `frontend/e2e/browserQa.mjs` verifies two simultaneous isolated browser contexts (`Athlete QA` and `Athlete B`) in real Chrome.
- **Remaining Security Limitations**: Single-process in-memory rate limiter requires Redis backing for multi-worker deployments; email verification (`is_email_verified=False`), password reset, and OAuth remain deferred.
