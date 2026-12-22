import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .ai.gpstation_provider import GpStationProvider
from .ai.mock_provider import MockProvider
from .ai.provider import Provider
from .db import open_database
from .routers import health, jobs, media, stories, turns
from .services.orchestrator import Orchestrator
from .settings import Settings


def _configure_logging() -> None:
    logger = logging.getLogger("novelu")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s:     [%(name)s] %(message)s"))
        logger.addHandler(handler)
        logger.propagate = False


def create_app(settings: Settings | None = None, provider: Provider | None = None) -> FastAPI:
    _configure_logging()
    config = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        sessions = open_database(config.data_dir)
        ai = provider or (
            MockProvider(config) if config.ai_provider == "mock" else GpStationProvider(config)
        )
        app.state.sessions = sessions
        app.state.provider = ai
        app.state.jobs = Orchestrator(sessions, ai, config.data_dir)
        try:
            yield
        finally:
            try:
                await app.state.jobs.close()
                await ai.close()
            finally:
                sessions.kw["bind"].dispose()

    api = FastAPI(title="Novelu", lifespan=lifespan)
    api.state.settings = config
    api.add_middleware(
        CORSMiddleware, allow_origins=config.cors_origins, allow_methods=["*"], allow_headers=["*"]
    )
    for module in (health, stories, turns, jobs, media):
        api.include_router(module.router, prefix="/api")
    return api


app = create_app()
