"""The knowledge task log stream is readable only by the account that started it.

Task ids are ``{type}_{timestamp}_{uuid8}`` — short and guessable — and the
stream manager is keyed by task id alone. The router therefore checks the owner
recorded when the id was generated, and answers a non-owner exactly like an
unknown id (404) so the refusal cannot confirm that the task exists.
"""

from __future__ import annotations

from contextlib import contextmanager
import importlib
from pathlib import Path
from uuid import uuid4

import pytest

pytest.importorskip("fastapi")

FastAPI = pytest.importorskip("fastapi").FastAPI
TestClient = pytest.importorskip("fastapi.testclient").TestClient

knowledge_router = importlib.import_module("mytutoros.api.routers.knowledge")
stream_module = importlib.import_module("mytutoros.api.utils.task_log_stream")
context = importlib.import_module("mytutoros.multi_user.context")
models = importlib.import_module("mytutoros.multi_user.models")

STREAM_URL = "/api/knowledge-bases/tasks/{task_id}/stream"


def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(knowledge_router.router, prefix="/api")
    return app


def _user(tmp_path: Path, user_id: str) -> models.CurrentUser:
    return models.CurrentUser(
        id=user_id,
        username=user_id,
        role="user",
        scope=models.UserScope(kind="user", user_id=user_id, root=tmp_path / user_id),
    )


@contextmanager
def _acting_as(user: models.CurrentUser):
    token = context.set_current_user(user)
    try:
        yield
    finally:
        context.reset_current_user(token)


def _started_task(owner: models.CurrentUser) -> str:
    with _acting_as(owner):
        return knowledge_router._build_unique_task_id("kb_upload", "kb-stream-owner")


def test_owner_streams_but_an_outsider_gets_the_unknown_task_refusal(tmp_path: Path) -> None:
    owner = _user(tmp_path, "owner")
    outsider = _user(tmp_path, "outsider")
    task_id = _started_task(owner)
    stream_module.get_task_stream_manager().emit_complete(task_id, "done")

    with TestClient(_app()) as client:
        with _acting_as(owner):
            owned = client.get(STREAM_URL.format(task_id=task_id))
        with _acting_as(outsider):
            denied = client.get(STREAM_URL.format(task_id=task_id))
            unknown = client.get(
                STREAM_URL.format(task_id=f"kb_upload_20200101_000000_{uuid4().hex[:8]}")
            )

    assert owned.status_code == 200
    assert owned.headers["content-type"].startswith("text/event-stream")
    assert "event: complete" in owned.text
    assert denied.status_code == 404
    assert denied.json() == unknown.json()


def test_a_task_with_no_recorded_owner_is_refused(tmp_path: Path) -> None:
    task_id = knowledge_router.TaskIDManager.get_instance().generate_task_id(
        "kb_upload", f"ownerless-{uuid4().hex}"
    )
    caller = _user(tmp_path, "caller")

    with TestClient(_app()) as client:
        with _acting_as(caller):
            response = client.get(STREAM_URL.format(task_id=task_id))

    assert response.status_code == 404
