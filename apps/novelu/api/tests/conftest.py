from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings


@pytest.fixture
def config():
    with TemporaryDirectory(dir=Path(__file__).parent) as directory:
        yield Settings(
            _env_file=None,
            ai_provider="mock",
            data_dir=directory,
            caemble_client_env="",
            default_image_width=160,
            default_image_height=96,
        )


@pytest.fixture
def client(config):
    with TestClient(create_app(config)) as c:
        yield c
