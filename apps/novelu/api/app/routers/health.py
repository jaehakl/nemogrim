from fastapi import APIRouter, Request
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from ..schemas import Catalog, Health, ReleaseSessions, SessionStatus

router = APIRouter(tags=["AI"])


@router.get("/health", response_model=Health)
async def health(request: Request):
    state = request.app.state
    try:
        with state.sessions() as db:
            db_ok = db.scalar(text("SELECT 1")) == 1
    except SQLAlchemyError:
        db_ok = False
    ai = await state.provider.health()
    return {
        "status": "ok" if db_ok and ai["ai_worker_available"] else "degraded",
        "ai_provider": state.settings.ai_provider,
        "gpstation_configured": state.settings.gpstation_configured,
        "db_ok": db_ok,
        "launchers_online": ai["launchers_online"],
        "ai_worker_available": ai["ai_worker_available"],
    }


@router.get("/ai/catalog", response_model=Catalog)
async def catalog(request: Request):
    return await request.app.state.provider.discover_catalog()


@router.post("/ai/catalog/refresh", response_model=Catalog)
async def refresh(request: Request):
    return await request.app.state.provider.discover_catalog(refresh=True)


@router.get("/ai/sessions", response_model=SessionStatus)
async def sessions(request: Request):
    return request.app.state.provider.session_status()


@router.post("/ai/sessions/release", response_model=SessionStatus)
async def release(body: ReleaseSessions, request: Request):
    provider = request.app.state.provider
    await provider.release_sessions(body.slot)
    return provider.session_status()
