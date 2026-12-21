"""Cron limits (item 604): per-owner job cap and minimum interval.

The cron suite under ``tests/services/cron`` is not part of PR CI; these
cases live in ``tests/core`` so a regression in the caps fails the
``backend-core`` lane.
"""

from __future__ import annotations

import pytest

from mytutoros.services.cron.service import (
    MAX_JOBS_PER_OWNER,
    MIN_INTERVAL_SECONDS,
    CronIntervalTooShortError,
    CronJobLimitError,
    CronOwner,
    CronSchedule,
    CronService,
)


def _owner(user_id: str = "u1") -> CronOwner:
    return CronOwner(kind="chat", user_id=user_id, session_id="s1")


def _every(seconds: int = 60) -> CronSchedule:
    return CronSchedule(kind="every", every_seconds=seconds)


def test_defaults_are_the_documented_constants(tmp_path) -> None:
    service = CronService(store_path=tmp_path / "jobs.sqlite3")
    assert service.max_jobs_per_owner == MAX_JOBS_PER_OWNER
    assert service.min_interval_seconds == MIN_INTERVAL_SECONDS


def test_over_job_cap_is_refused(tmp_path) -> None:
    service = CronService(store_path=tmp_path / "jobs.sqlite3", max_jobs_per_owner=2)
    for index in range(2):
        service.add_job(name=f"job {index}", message="x", schedule=_every(), owner=_owner())

    with pytest.raises(CronJobLimitError) as info:
        service.add_job(name="one too many", message="x", schedule=_every(), owner=_owner())

    assert info.value.code == "cron_job_limit"
    assert "maximum" in str(info.value)
    # The cap is per owner: another conversation still has its own budget.
    service.add_job(name="other", message="x", schedule=_every(), owner=_owner("u2"))


def test_below_minimum_interval_is_refused(tmp_path) -> None:
    service = CronService(store_path=tmp_path / "jobs.sqlite3")

    with pytest.raises(CronIntervalTooShortError) as info:
        service.add_job(
            name="too often",
            message="x",
            schedule=_every(MIN_INTERVAL_SECONDS - 1),
            owner=_owner(),
        )

    assert info.value.code == "cron_interval_too_short"
    assert service.list_jobs() == []


def test_second_resolution_cron_expression_is_refused(tmp_path) -> None:
    pytest.importorskip("croniter")
    service = CronService(store_path=tmp_path / "jobs.sqlite3")

    with pytest.raises(CronIntervalTooShortError):
        service.add_job(
            name="every ten seconds",
            message="x",
            schedule=CronSchedule(kind="cron", expr="*/10 * * * * *"),
            owner=_owner(),
        )


def test_valid_job_still_works(tmp_path) -> None:
    service = CronService(store_path=tmp_path / "jobs.sqlite3")
    job = service.add_job(
        name="fine",
        message="x",
        schedule=_every(MIN_INTERVAL_SECONDS),
        owner=_owner(),
    )
    assert service.get_job(job.id) is job
    assert service.list_jobs(owner_key="chat:u1") == [job]


def test_tool_reports_the_coded_refusal(tmp_path, monkeypatch) -> None:
    import mytutoros.tools.cron_tool as tool_mod

    service = CronService(store_path=tmp_path / "jobs.sqlite3", max_jobs_per_owner=1)
    monkeypatch.setattr(tool_mod, "get_cron_service", lambda: service)
    request = {
        "action": "schedule",
        "message": "x",
        "every_seconds": 60,
        "_cron_owner": {"kind": "chat", "user_id": "u1", "session_id": "s1"},
    }

    first = tool_mod.run_cron_action(request)
    assert first.ok, first.text

    refused = tool_mod.run_cron_action(request)
    assert refused.ok is False
    assert refused.meta == {"code": "cron_job_limit"}
    assert "maximum" in refused.text
