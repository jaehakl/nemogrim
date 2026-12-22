from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from ..db import RUNNING, Branch, GenerationJob, Story, Turn, now
from ..errors import conflict, missing
from ..schemas import (
    BranchDetail,
    Regenerate,
    StoryCreate,
    StoryDetail,
    StorySettings,
    TreeNode,
    TurnCreate,
    new_id,
)


def require[T](db: Session, model: type[T], key: str) -> T:
    obj = db.get(model, key)
    if obj is None:
        raise missing(model.__name__)
    return obj


def owned[T](db: Session, model: type[T], key: str, story: Story) -> T:
    obj = require(db, model, key)
    if obj.story_id != story.id:
        raise missing(model.__name__)
    return obj


def editable(turn: Turn):
    if turn.status in RUNNING:
        raise conflict("생성 중인 턴입니다. 작업이 끝나거나 취소된 후 다시 시도하세요.")


def create_story(db: Session, request: StoryCreate) -> tuple[Story, Branch]:
    story_id, branch_id, root_id = new_id(), new_id(), new_id()
    story = Story(
        id=story_id,
        title=request.title,
        premise=request.premise,
        settings=request.settings.model_dump(),
        active_branch_id=branch_id,
    )
    db.add(story)
    db.flush()
    branch = Branch(
        id=branch_id, name="메인", story_id=story_id, root_turn_id=root_id, head_turn_id=root_id
    )
    world = request.context.world
    world.title = world.title or story.title
    world.premise = world.premise or story.premise
    root = Turn(
        id=root_id,
        story_id=story_id,
        branch_id=branch_id,
        turn_index=0,
        context_snapshot=request.context.model_dump(),
        status="completed",
        image_status="none",
    )
    db.add_all([branch, root])
    db.flush()
    return story, branch


def hub(db: Session):
    counts = (
        select(Turn.story_id, func.count().label("total"))
        .where(Turn.turn_index > 0)
        .group_by(Turn.story_id)
        .subquery()
    )
    branches = (
        select(Branch.story_id, func.count().label("total")).group_by(Branch.story_id).subquery()
    )
    rows = db.execute(
        select(Story, Branch.name, Turn, counts.c.total, branches.c.total)
        .join(Branch, Branch.id == Story.active_branch_id)
        .join(Turn, Turn.id == Branch.head_turn_id)
        .outerjoin(counts, counts.c.story_id == Story.id)
        .join(branches, branches.c.story_id == Story.id)
        .order_by(Story.updated_at.desc())
    )
    return [
        {
            **StoryDetail.model_validate(story).model_dump(),
            "active_branch_name": name,
            "turn_count": count or 0,
            "branch_count": branch_count,
            "thumbnail_url": head.image_url,
            "latest_turn": TreeNode.model_validate(head) if head.turn_index else None,
        }
        for story, name, head, count, branch_count in rows
    ]


def branches_for(db: Session, story_id: str):
    return list(
        db.scalars(select(Branch).where(Branch.story_id == story_id).order_by(Branch.created_at))
    )


def story_detail(db: Session, story: Story):
    return {
        **StoryDetail.model_validate(story).model_dump(),
        "branches": [BranchDetail.model_validate(b) for b in branches_for(db, story.id)],
    }


def timeline(db: Session, head_id: str, limit: int | None = None) -> list[Turn]:
    # Follow parent pointers across branch boundaries. Never include the setup node in replay.
    path = select(Turn.id, Turn.parent_turn_id).where(Turn.id == head_id).cte(recursive=True)
    path = path.union_all(
        select(Turn.id, Turn.parent_turn_id).join(path, Turn.id == path.c.parent_turn_id)
    )
    query = (
        select(Turn)
        .join(path, Turn.id == path.c.id)
        .where(Turn.turn_index > 0)
        .options(selectinload(Turn.beats))
        .order_by(Turn.turn_index.desc())
        .limit(limit)
    )
    return list(reversed(db.scalars(query).all()))


def delete_branch(db: Session, branch: Branch) -> list[str]:
    story = require(db, Story, branch.story_id)
    others = [b for b in branches_for(db, story.id) if b.id != branch.id]
    if not others:
        raise conflict("마지막 분기는 삭제할 수 없습니다.")
    ensure_idle(db, story.id)
    turns = {t.id: t for t in db.scalars(select(Turn).where(Turn.story_id == story.id))}
    # Transfer ancestors to a surviving branch that actually uses them.
    owners = {}
    for other in others:
        cursor = other.head_turn_id
        while cursor and cursor not in owners:
            owners[cursor] = other.id
            cursor = turns[cursor].parent_turn_id

    obsolete = []
    for turn in turns.values():
        if turn.id not in owners:
            obsolete.append(turn)
        elif turn.branch_id == branch.id:
            turn.branch_id = owners[turn.id]
    if story.active_branch_id == branch.id:
        story.active_branch_id = others[0].id
    story.updated_at = now()
    db.flush()
    db.execute(delete(Turn).where(Turn.id.in_([t.id for t in obsolete])))
    db.delete(branch)
    return [t.image_path for t in obsolete if t.image_path]


def ensure_idle(db: Session, story_id: str):
    if db.scalar(
        select(GenerationJob.id).where(
            GenerationJob.story_id == story_id, GenerationJob.status.in_(RUNNING)
        )
    ):
        raise conflict("진행 중인 작업을 먼저 취소하세요.")


def fork(db: Session, story: Story, parent: Turn, name: str | None) -> Branch:
    count = db.scalar(select(func.count()).select_from(Branch).where(Branch.story_id == story.id))
    branch = Branch(
        id=new_id(),
        story_id=story.id,
        name=name or f"분기 {count + 1}",
        root_turn_id=parent.id,
        head_turn_id=parent.id,
    )
    db.add(branch)
    return branch


def append_turn(db: Session, story: Story, request: TurnCreate, *, force_fork=False) -> Turn:
    branch = owned(db, Branch, request.branch_id or story.active_branch_id, story)
    parent = owned(db, Turn, request.from_turn_id or branch.head_turn_id, story)
    editable(parent)
    snapshot = parent.context_snapshot
    if parent.turn_index and not parent.beats:
        # Preserve any manual context/pin edits on the failed turn while rewinding the parent link.
        parent = require(db, Turn, parent.parent_turn_id)
    if force_fork or parent.id != branch.head_turn_id:
        branch = fork(db, story, parent, request.branch_name)
    turn = Turn(
        id=new_id(),
        story_id=story.id,
        branch_id=branch.id,
        parent_turn_id=parent.id,
        turn_index=parent.turn_index + 1,
        user_input=request.user_input,
        is_auto_continue=request.is_auto_continue or not request.user_input.strip(),
        context_snapshot=snapshot,
    )
    branch.head_turn_id = turn.id
    story.active_branch_id = branch.id
    story.updated_at = now()
    db.add(turn)
    db.flush()
    return turn


def regenerate(db: Session, turn: Turn, request: Regenerate) -> Turn:
    editable(turn)
    if not turn.turn_index:
        raise conflict("초기 설정은 재생성할 수 없습니다.")
    story = require(db, Story, turn.story_id)
    if request.as_new_branch:
        return append_turn(
            db,
            story,
            TurnCreate(
                from_turn_id=turn.parent_turn_id,
                branch_id=turn.branch_id,
                user_input=turn.user_input,
                is_auto_continue=turn.is_auto_continue,
                branch_name=request.branch_name,
            ),
            force_fork=True,
        )
    if db.scalar(select(Turn.id).where(Turn.parent_turn_id == turn.id)):
        raise conflict("후속 턴이 있습니다. as_new_branch=true로 새 분기를 만드세요.")
    story.updated_at = now()
    return turn


def queue_job(db: Session, turn: Turn, job_type: str) -> GenerationJob:
    turn.status = "generating"
    turn.image_status = "generating" if job_type == "image" else "pending"
    job = GenerationJob(id=new_id(), story_id=turn.story_id, turn_id=turn.id, job_type=job_type)
    db.add(job)
    db.flush()
    return job


def update_settings(story: Story, changes: StorySettings):
    story.settings = {**story.settings, **changes.model_dump(exclude_unset=True)}
