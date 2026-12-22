@echo off
cd /d "%~dp0"
set PYTHONDONTWRITEBYTECODE=1
poetry run uvicorn app.main:app --reload --host 127.0.0.1 --port 8003
