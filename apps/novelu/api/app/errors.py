from fastapi import HTTPException
from pydantic import ValidationError


class ProviderError(Exception):
    """Only safe, local messages may cross the API boundary."""


def failure_message(exc: Exception) -> str:
    if isinstance(exc, ProviderError):
        return str(exc)
    if isinstance(exc, TimeoutError):
        return "AI 작업 시간이 초과되었습니다."
    if isinstance(exc, ValidationError):
        return "생성된 응답 형식이 올바르지 않습니다."
    return f"작업 중 오류가 발생했습니다 ({type(exc).__name__})."


def missing(entity: str) -> HTTPException:
    return HTTPException(404, f"{entity}을(를) 찾을 수 없습니다.")


def conflict(message: str) -> HTTPException:
    return HTTPException(409, message)
