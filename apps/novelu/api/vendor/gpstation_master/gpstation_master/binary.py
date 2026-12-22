from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any
from .constants import HEADER_BYTES, ATTACHMENT_CHUNK_SIZE

def encode_binary_frame(header: Mapping[str, Any], body: bytes) -> bytes:
    header_bytes = json.dumps(dict(header), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return len(header_bytes).to_bytes(4, "big") + header_bytes + body


def decode_binary_frame(frame: bytes) -> tuple[dict[str, Any], bytes]:
    if len(frame) < 4:
        raise ValueError("Truncated attachment frame")
    if len(frame) > 4 + HEADER_BYTES + ATTACHMENT_CHUNK_SIZE:
        raise ValueError("Attachment frame exceeds its byte limit")
    header_length = int.from_bytes(frame[:4], "big")
    if not 0 < header_length <= HEADER_BYTES or 4 + header_length > len(frame):
        raise ValueError("Invalid attachment header length")
    header = json.loads(frame[4 : 4 + header_length].decode("utf-8"))
    if not isinstance(header, dict):
        raise ValueError("Invalid attachment header")
    return header, frame[4 + header_length :]
