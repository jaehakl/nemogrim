from pathlib import Path

API_DIR = Path(__file__).resolve().parents[1]
DEFAULT_DATA_DIR = API_DIR.parent / "data"


def media_dir(data_dir: Path, story_id: str) -> Path:
    directory = data_dir / "media" / story_id
    if directory.resolve().parent != (data_dir.resolve() / "media"):
        raise ValueError("잘못된 미디어 경로입니다.")
    return directory


def media_file(data_dir: Path, story_id: str, filename: str) -> Path:
    directory = media_dir(data_dir, story_id)
    path = directory / filename
    if path.resolve().parent != directory.resolve():
        raise ValueError("잘못된 이미지 경로입니다.")
    return path
