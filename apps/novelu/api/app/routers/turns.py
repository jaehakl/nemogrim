from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError

from ..db import Story, Turn, TurnBeat, now
from ..errors import conflict
from ..schemas import (
    Beat,
    BeatDetail,
    BeatPatch,
    ContextEdit,
    ImageAccepted,
    ImageRequest,
    Regenerate,
    TurnAccepted,
    TurnCreate,
    TurnDetail,
    TurnPatch,
)
from ..services import story_service as service

router = APIRouter(tags=["Turns"])


@router.post("/stories/{story_id}/turns", status_code=202, response_model=TurnAccepted)
async def generate(story_id: str, body: TurnCreate, request: Request):
    state = request.app.state
    with state.sessions.begin() as db:
        story = service.require(db, Story, story_id)
        turn = service.append_turn(db, story, body)
        job = service.queue_job(db, turn, "turn")
    state.jobs.start(job)
    return {"job_id": job.id, "turn_id": turn.id, "branch_id": turn.branch_id}


@router.get("/turns/{turn_id}")
async def detail(turn_id: str, request: Request) -> TurnDetail:
    with request.app.state.sessions() as db:
        return TurnDetail.model_validate(service.require(db, Turn, turn_id))


@router.patch("/turns/{turn_id}")
async def edit_turn(turn_id: str, body: TurnPatch, request: Request) -> TurnDetail:
    with request.app.state.sessions.begin() as db:
        turn = service.require(db, Turn, turn_id)
        service.editable(turn)
        for key, value in body.model_dump(exclude_none=True).items():
            setattr(turn, key, value)
        service.require(db, Story, turn.story_id).updated_at = now()
        return TurnDetail.model_validate(turn)


@router.post("/turns/{turn_id}/regenerate", status_code=202, response_model=TurnAccepted)
async def regenerate(
    turn_id: str, request: Request, body: Regenerate | None = None, as_new_branch: bool = False
):
    state = request.app.state
    body = body or Regenerate()
    body.as_new_branch |= as_new_branch
    with state.sessions.begin() as db:
        turn = service.regenerate(db, service.require(db, Turn, turn_id), body)
        job = service.queue_job(db, turn, "regenerate")
    state.jobs.start(job)
    return {"job_id": job.id, "turn_id": turn.id, "branch_id": turn.branch_id}


@router.post("/turns/{turn_id}/regenerate-image", status_code=202, response_model=ImageAccepted)
async def regenerate_image(turn_id: str, request: Request, body: ImageRequest | None = None):
    state = request.app.state
    body = body or ImageRequest()
    with state.sessions.begin() as db:
        turn = service.require(db, Turn, turn_id)
        service.editable(turn)
        if not turn.beats:
            raise conflict("장면을 먼저 생성하세요.")
        if body.image_prompt is not None:
            turn.image_prompt = body.image_prompt
        if body.negative_prompt is not None:
            turn.negative_prompt = body.negative_prompt
        job = service.queue_job(db, turn, "image")
    state.jobs.start(job, body)
    return {"job_id": job.id, "turn_id": turn.id}


@router.patch("/turns/{turn_id}/context")
async def edit_context(turn_id: str, body: ContextEdit, request: Request) -> TurnDetail:
    with request.app.state.sessions.begin() as db:
        turn = service.require(db, Turn, turn_id)
        service.editable(turn)
        turn.context_snapshot = body.context.model_dump()
        service.require(db, Story, turn.story_id).updated_at = now()
        return TurnDetail.model_validate(turn)


@router.patch("/beats/{beat_id}")
async def edit_beat(beat_id: str, body: BeatPatch, request: Request) -> BeatDetail:
    with request.app.state.sessions.begin() as db:
        beat = service.require(db, TurnBeat, beat_id)
        turn = service.require(db, Turn, beat.turn_id)
        service.editable(turn)
        current = Beat.model_validate(beat, from_attributes=True).model_dump()
        try:
            updated = Beat.model_validate({**current, **body.model_dump(exclude_unset=True)})
        except ValidationError:
            raise HTTPException(422, "대사에는 화자와 본문이 필요합니다.") from None
        for key, value in updated.model_dump().items():
            setattr(beat, key, value)
        service.require(db, Story, turn.story_id).updated_at = now()
        return BeatDetail.model_validate(beat)
