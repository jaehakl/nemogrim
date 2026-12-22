from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

from ..db import Turn
from ..errors import missing
from ..paths import media_file
from ..services.story_service import require

router = APIRouter(tags=["Media"])


@router.get(
    "/media/turns/{turn_id}/image",
    response_class=FileResponse,
    responses={200: {"content": {"image/png": {}, "image/jpeg": {}}}},
)
async def image(turn_id: str, request: Request):
    with request.app.state.sessions() as db:
        turn = require(db, Turn, turn_id)
        if not turn.image_path:
            raise missing("이미지")
        path = media_file(request.app.state.settings.data_dir, turn.story_id, turn.image_path)
    if not path.is_file():
        raise missing("이미지")
    return FileResponse(path, headers={"Cache-Control": "no-cache"})
