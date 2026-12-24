"""MuScriptor를 불러 음원을 MIDI로 옮긴다. 진행 상황을 표준 출력에 한 줄에 하나씩 JSON으로 쓴다."""

import json
import os
import sys
import traceback
from pathlib import Path

channel = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8")
# 라이브러리가 출력하는 글이 결과에 섞이지 않게 한다.
sys.stdout = sys.stderr


def send(kind: str, **fields) -> None:
    channel.write(json.dumps({"type": kind, **fields}, ensure_ascii=False) + "\n")
    channel.flush()


def probe() -> None:
    import muscriptor  # noqa: F401
    import torch
    from beat_this.inference import load_checkpoint

    # 박자를 찾는 모델. 미리 받아 두지 않으면 처음 추출할 때 받는다.
    load_checkpoint("final0")
    name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    send("probe", gpu=name)


def transcribe(audio: str, output: str, model_name: str, instruments: list[str]) -> None:
    import io

    import mido
    from muscriptor import TranscriptionModel
    from muscriptor.events import ProgressEvent
    from muscriptor.utils.beats import read_bar_offset

    send("progress", phase="load", completed=0, total=0)
    model = TranscriptionModel.load_model(model_name)
    send("progress", phase="beats", completed=0, total=0)
    grid = model.detect_beat_grid_for(audio, "best-effort")
    notes = []
    for event in model.transcribe(audio, instruments=instruments or None):
        if isinstance(event, ProgressEvent):
            send("progress", phase="notes", completed=event.completed, total=event.total)
        else:
            notes.append(event)
    if not notes:
        send("error", code="empty", message="음원에서 음표를 찾지 못했습니다")
        return
    send("progress", phase="write", completed=0, total=0)
    if grid is not None:
        grid = grid.with_onset_delay([event.start_time for event in notes if hasattr(event, "start_time")])
    data = model.events_to_midi_bytes(iter(notes), beat_grid=grid)
    Path(output).write_bytes(data)
    # 음표를 마디에 맞추려고 늦춘 시간. 곡의 0틱은 그만큼 앞선 음원의 시각이다.
    send("done", offset=-read_bar_offset(mido.MidiFile(file=io.BytesIO(data))), beats=grid is not None)


def main() -> int:
    request = json.loads(sys.argv[1])
    try:
        if request["command"] == "probe":
            probe()
        else:
            transcribe(request["audio"], request["output"], request["model"], request["instruments"])
        return 0
    except Exception as error:
        traceback.print_exc()
        name = type(error).__name__
        code = "auth" if name == "ModelDownloadError" else "memory" if name == "OutOfMemoryError" else "failed"
        send("error", code=code, message=f"{name}: {error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
