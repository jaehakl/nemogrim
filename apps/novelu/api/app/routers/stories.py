import shutil

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from ..db import Branch, Story, Turn, now
from ..errors import failure_message
from ..paths import media_dir, media_file
from ..schemas import (
    BranchDetail,
    BranchPatch,
    BranchTree,
    HubEntry,
    QuickStartDraft,
    QuickStartRequest,
    StoryCreate,
    StoryCreated,
    StoryDetail,
    StoryPatch,
    StoryWithBranches,
    TreeNode,
    TurnCreate,
    TurnDetail,
)
from ..services import story_service as service

router = APIRouter(tags=["Stories"])


@router.get("/stories", response_model=list[HubEntry])
async def list_stories(request: Request):
    with request.app.state.sessions() as db:
        return service.hub(db)


@router.post("/stories/quickstart-draft")
async def draft(body: QuickStartRequest, request: Request) -> QuickStartDraft:
    try:
        return await request.app.state.provider.quickstart(body)
    except Exception as exc:  # noqa: BLE001 - redact upstream details at the HTTP boundary
        raise HTTPException(502, failure_message(exc)) from None


@router.post(
    "/stories", status_code=201, response_model=StoryCreated, response_model_exclude_unset=True
)
async def create(body: StoryCreate, request: Request):
    state = request.app.state
    with state.sessions.begin() as db:
        story, branch = service.create_story(db, body)
        if body.auto_start_first_turn:
            turn = service.append_turn(db, story, TurnCreate(user_input=body.first_turn_input))
            job = service.queue_job(db, turn, "turn")
    result = {
        "story": StoryDetail.model_validate(story),
        "active_branch": BranchDetail.model_validate(branch),
    }
    if body.auto_start_first_turn:
        state.jobs.start(job)
        result["initial_job"] = {"job_id": job.id, "turn_id": turn.id, "branch_id": branch.id}
    return result


@router.get("/stories/{story_id}", response_model=StoryWithBranches)
async def get_story(story_id: str, request: Request):
    with request.app.state.sessions() as db:
        return service.story_detail(db, service.require(db, Story, story_id))


@router.patch("/stories/{story_id}", response_model=StoryWithBranches)
async def patch_story(story_id: str, body: StoryPatch, request: Request):
    with request.app.state.sessions.begin() as db:
        story = service.require(db, Story, story_id)
        if body.title:
            story.title = body.title
        if body.active_branch_id:
            story.active_branch_id = service.owned(db, Branch, body.active_branch_id, story).id
        if body.settings:
            service.update_settings(story, body.settings)
        story.updated_at = now()
        return service.story_detail(db, story)


@router.delete("/stories/{story_id}", status_code=204)
async def delete_story(story_id: str, request: Request):
    state = request.app.state
    with state.sessions.begin() as db:
        story = service.require(db, Story, story_id)
        service.ensure_idle(db, story.id)
        directory = media_dir(state.settings.data_dir, story.id)
        db.delete(story)
    if directory.is_dir():
        shutil.rmtree(directory)


@router.get("/stories/{story_id}/branches", response_model=BranchTree)
async def tree(story_id: str, request: Request):
    with request.app.state.sessions() as db:
        story = service.require(db, Story, story_id)
        nodes = db.scalars(
            select(Turn).where(Turn.story_id == story_id).order_by(Turn.turn_index, Turn.created_at)
        )
        return {
            "active_branch_id": story.active_branch_id,
            "branches": [
                BranchDetail.model_validate(b) for b in service.branches_for(db, story.id)
            ],
            "nodes": [TreeNode.model_validate(t) for t in nodes],
        }


@router.patch("/branches/{branch_id}")
async def rename(branch_id: str, body: BranchPatch, request: Request) -> BranchDetail:
    with request.app.state.sessions.begin() as db:
        branch = service.require(db, Branch, branch_id)
        branch.name = body.name
        return BranchDetail.model_validate(branch)


@router.delete("/branches/{branch_id}", status_code=204)
async def remove_branch(branch_id: str, request: Request):
    state = request.app.state
    with state.sessions.begin() as db:
        branch = service.require(db, Branch, branch_id)
        files = service.delete_branch(db, branch)
    for filename in files:
        media_file(state.settings.data_dir, branch.story_id, filename).unlink(missing_ok=True)


@router.get("/branches/{branch_id}/turns")
async def history(branch_id: str, request: Request) -> list[TurnDetail]:
    with request.app.state.sessions() as db:
        branch = service.require(db, Branch, branch_id)
        return [TurnDetail.model_validate(t) for t in service.timeline(db, branch.head_turn_id)]


@router.get("/branches/{branch_id}/replay")
async def replay(branch_id: str, request: Request) -> list[TurnDetail]:
    return [t for t in await history(branch_id, request) if t.beats]
