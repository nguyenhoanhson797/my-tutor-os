from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import patch

import pytest

from mytutoros.knowledge.manager import KnowledgeBaseManager
from mytutoros.services.web_source import scheduler as scheduler_module
from mytutoros.services.web_source.repository import (
    SQLiteWebSourceSyncRepository,
)
from mytutoros.services.web_source.sync import WebSyncResult


@pytest.mark.asyncio
async def test_scheduler_does_not_record_success_when_sync_returns_after_deadline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager = KnowledgeBaseManager(base_dir=str(tmp_path / "kbs"))
    (manager.base_dir / "kb").mkdir(parents=True)
    (manager.base_dir / "kb" / "metadata.json").write_text("{}", encoding="utf-8")
    manager.register_knowledge_base("kb")
    manager.add_web_source("kb", "https://example.com/docs/")
    repository = SQLiteWebSourceSyncRepository(tmp_path / "jobs.sqlite")
    scheduler = scheduler_module.WebSourceSyncScheduler(
        repository=repository, manager_factory=lambda: manager
    )
    await scheduler._synchronize_sources()
    job = repository.list_jobs("local-admin", "kb")[0]
    monkeypatch.setattr(scheduler_module, "WEB_SYNC_JOB_MAX_SECONDS", 0.05)

    async def swallows_cancel_sync(**_kwargs):
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            return WebSyncResult(ok=True)

    with patch("mytutoros.services.web_source.sync.sync_source", swallows_cancel_sync):
        await scheduler._run_job(job)

    persisted = repository.get(repository.key(job))
    assert persisted is not None
    assert persisted.state == "error"
    assert persisted.attempt == 1
    assert "maximum run time" in (persisted.error or "")
    assert persisted.lease_until_ms is None, "a timed-out job must not keep its lease"
