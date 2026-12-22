from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    UniqueConstraint,
    create_engine,
    event,
    select,
    update,
)
from sqlalchemy.engine import URL
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

from .schemas import new_id


def now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


class Base(DeclarativeBase):
    id: Mapped[str] = mapped_column(primary_key=True, default=new_id)
    created_at: Mapped[datetime] = mapped_column(default=now)


# A story, its initial branch and Turn 0 reference each other on creation.
def deferred(target: str) -> ForeignKey:
    return ForeignKey(target, deferrable=True, initially="DEFERRED")


class Story(Base):
    __tablename__ = "stories"
    title: Mapped[str]
    premise: Mapped[str]
    active_branch_id: Mapped[str] = mapped_column(deferred("branches.id"))
    settings: Mapped[dict] = mapped_column("settings_json", JSON)
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


class Branch(Base):
    __tablename__ = "branches"
    story_id: Mapped[str] = mapped_column(ForeignKey("stories.id", ondelete="CASCADE"), index=True)
    name: Mapped[str]
    root_turn_id: Mapped[str] = mapped_column(deferred("turns.id"))
    head_turn_id: Mapped[str] = mapped_column(deferred("turns.id"))


class Turn(Base):
    __tablename__ = "turns"
    story_id: Mapped[str] = mapped_column(ForeignKey("stories.id", ondelete="CASCADE"), index=True)
    branch_id: Mapped[str] = mapped_column(deferred("branches.id"), index=True)
    parent_turn_id: Mapped[str | None] = mapped_column(deferred("turns.id"), index=True)
    turn_index: Mapped[int]
    user_input: Mapped[str] = mapped_column(default="")
    is_auto_continue: Mapped[bool] = mapped_column(default=False)
    status: Mapped[str] = mapped_column(default="generating")
    summary: Mapped[str] = mapped_column(default="")
    image_prompt: Mapped[str] = mapped_column(default="")
    negative_prompt: Mapped[str] = mapped_column(default="")
    image_status: Mapped[str] = mapped_column(default="pending")
    image_path: Mapped[str | None]
    image_meta: Mapped[dict] = mapped_column("image_meta_json", JSON, default=dict)
    context_snapshot: Mapped[dict] = mapped_column("context_snapshot_json", JSON)
    context_diff: Mapped[list] = mapped_column("context_diff_json", JSON, default=list)
    beats: Mapped[list["TurnBeat"]] = relationship(
        order_by="TurnBeat.order_index", cascade="all, delete-orphan", passive_deletes=True
    )

    @property
    def image_url(self) -> str | None:
        return f"/api/media/turns/{self.id}/image" if self.image_path else None


class TurnBeat(Base):
    __tablename__ = "turn_beats"
    __table_args__ = (
        UniqueConstraint("turn_id", "order_index"),
        CheckConstraint("kind IN ('narration', 'dialogue')"),
    )
    turn_id: Mapped[str] = mapped_column(ForeignKey("turns.id", ondelete="CASCADE"))
    order_index: Mapped[int]
    kind: Mapped[str]
    speaker_id: Mapped[str | None]
    speaker_name: Mapped[str | None]
    text_ko: Mapped[str]
    delivery_cue_ko: Mapped[str | None]


class GenerationJob(Base):
    __tablename__ = "generation_jobs"
    story_id: Mapped[str | None] = mapped_column(
        ForeignKey("stories.id", ondelete="CASCADE"), index=True
    )
    turn_id: Mapped[str | None] = mapped_column(
        ForeignKey("turns.id", ondelete="CASCADE"), index=True
    )
    job_type: Mapped[str]
    status: Mapped[str] = mapped_column(default="pending")
    stage: Mapped[str] = mapped_column(default="pending")
    progress: Mapped[dict] = mapped_column("progress_json", JSON, default=dict)
    error: Mapped[str | None]
    updated_at: Mapped[datetime] = mapped_column(default=now, onupdate=now)


RUNNING = ("pending", "generating")


def open_database(data_dir: Path):
    data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(
        URL.create("sqlite", database=str(data_dir / "novelu.sqlite3")),
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def configure(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")

    with engine.begin() as connection:
        version = connection.exec_driver_sql("PRAGMA user_version").scalar()
        if version not in (0, 1):
            raise RuntimeError("지원하지 않는 데이터베이스 버전입니다.")
        Base.metadata.create_all(connection)
        connection.exec_driver_sql("PRAGMA user_version=1")

    sessions = sessionmaker(engine, expire_on_commit=False)
    with sessions.begin() as db:
        db.execute(
            update(GenerationJob)
            .where(GenerationJob.status.in_(RUNNING))
            .values(
                status="failed", stage="failed", error="서버가 재시작되어 작업이 중단되었습니다"
            )
        )
        for turn in db.scalars(select(Turn).where(Turn.status == "generating")):
            turn.status = "partial_failed" if turn.beats else "failed"
            if turn.image_status in RUNNING:
                turn.image_status = "failed"
    return sessions
