from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import Settings, get_settings
from app.database import engine
from app.routers import auth, dashboard, exercises, health, migrations, nutrition, progress, workouts, xp

API_V1_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Manage application startup and clean database engine disposal on shutdown."""
    yield
    engine.dispose()


def create_app(settings_override: Settings | None = None) -> FastAPI:
    """Create and configure the EVOLV FastAPI application."""
    settings = settings_override or get_settings()

    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        lifespan=lifespan,
    )
    if settings_override is not None:
        application.dependency_overrides[get_settings] = lambda: settings_override

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Requested-With",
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
