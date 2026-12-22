from typing import Annotated

from fastapi import APIRouter, Header, Request
from fastapi.responses import StreamingResponse

from ..db import GenerationJob
from ..schemas import JobDetail
from ..services.story_service import require

router = APIRouter(tags=["Jobs"])


@router.get("/jobs/{job_id}")
async def detail(job_id: str, request: Request) -> JobDetail:
    with request.app.state.sessions() as db:
        return JobDetail.model_validate(require(db, GenerationJob, job_id))


@router.get(
    "/jobs/{job_id}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
)
async def events(job_id: str, request: Request, last_event_id: Annotated[int, Header(ge=0)] = 0):
    job = await detail(job_id, request)
    stream = request.app.state.jobs.bus.subscribe(job, last_event_id)
    return StreamingResponse(
        stream,
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/jobs/{job_id}/cancel")
async def cancel(job_id: str, request: Request) -> JobDetail:
    await request.app.state.jobs.cancel(job_id)
    return await detail(job_id, request)
