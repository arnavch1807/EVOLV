from __future__ import annotations

import logging
import re
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import Settings, get_settings
from app.database import engine
from app.logging_config import configure_logging, request_id_ctx
from app.routers import auth, dashboard, exercises, health, migrations, nutrition, progress, workouts, xp

API_V1_PREFIX = "/api/v1"
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")
_http_logger = logging.getLogger("evolv.http")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Manage application startup and clean database engine disposal on shutdown."""
    yield
    engine.dispose()


def create_app(settings_override: Settings | None = None) -> FastAPI:
    """Create and configure the EVOLV FastAPI application."""
    configure_logging()
    settings = settings_override or get_settings()

    expose_docs = settings.APP_ENV != "production" or settings.EXPOSE_API_DOCS
    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        debug=settings.DEBUG,
        docs_url="/docs" if expose_docs else None,
        redoc_url="/redoc" if expose_docs else None,
        openapi_url="/openapi.json" if expose_docs else None,
        lifespan=lifespan,
    )
    if settings_override is not None:
        application.dependency_overrides[get_settings] = lambda: settings_override

    @application.middleware("http")
    async def request_correlation_middleware(request: Request, call_next):
        incoming = request.headers.get("X-Request-ID", "").strip()
        req_id = incoming if _REQUEST_ID_RE.match(incoming) else uuid.uuid4().hex
        token = request_id_ctx.set(req_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.perf_counter() - start) * 1000, 1)
            _http_logger.exception(
                "Unhandled error on %s %s (%sms)",
                request.method,
                request.url.path,
                duration_ms,
            )
            request_id_ctx.reset(token)
            return JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={
                    "detail": "An internal server error occurred.",
                    "request_id": req_id,
                },
                headers={"X-Request-ID": req_id},
            )

        duration_ms = round((time.perf_counter() - start) * 1000, 1)
        _http_logger.info(
            "%s %s -> %s (%sms)",
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
        )
        response.headers["X-Request-ID"] = req_id
        request_id_ctx.reset(token)
        return response

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Requested-With",
            "X-Request-ID",
            "X-Dev-User-Id",
        ],
    )

    application.include_router(health.router, prefix=API_V1_PREFIX)
    application.include_router(auth.router, prefix=API_V1_PREFIX)
    application.include_router(exercises.router, prefix=API_V1_PREFIX)
    application.include_router(workouts.router, prefix=API_V1_PREFIX)
    application.include_router(nutrition.router, prefix=API_V1_PREFIX)
    application.include_router(xp.router, prefix=API_V1_PREFIX)
    application.include_router(dashboard.router, prefix=API_V1_PREFIX)
    application.include_router(progress.router, prefix=API_V1_PREFIX)
    application.include_router(migrations.router, prefix=API_V1_PREFIX)
    return application


app = create_app()
