"""GitHub KB sources must be bounded by an explicit repository allowlist.

A GitHub source registered for one user's KB is fetched with the deployment
``GITHUB_TOKEN``. Without an allowlist, any user who can write their own KB can
sync any private repository the deployment token can read. The contract pinned
here is the per-deployment repository allowlist
``MYTUTOROS_GITHUB_REPO_ALLOWLIST``: checked at registration before anything is
stored, and again at sync time before any GitHub client call. On an
authentication-enabled host an unset allowlist fails closed for both; on the
AUTH-off single-operator desktop it keeps the legacy allow-all behaviour unless
an allowlist is configured.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from mytutoros.knowledge.manager import KnowledgeBaseManager
from mytutoros.multi_user.paths import local_admin_user
from mytutoros.services.github_source import sync as sync_module
from mytutoros.services.github_source.sync_service import GitHubSourceSyncService

ENV_VAR = "MYTUTOROS_GITHUB_REPO_ALLOWLIST"


def _set_auth(monkeypatch: pytest.MonkeyPatch, enabled: bool) -> None:
    monkeypatch.setattr("mytutoros.services.auth.AUTH_ENABLED", enabled)


def _make_manager(tmp_path: Path) -> KnowledgeBaseManager:
    manager = KnowledgeBaseManager(base_dir=str(tmp_path / "kbs"))
    (manager.base_dir / "kb").mkdir(parents=True)
    manager.register_knowledge_base("kb")
    return manager


def _metadata_file(manager: KnowledgeBaseManager) -> Path:
    return manager.base_dir / "kb" / "metadata.json"


def _metadata_snapshot(manager: KnowledgeBaseManager) -> bytes | None:
    path = _metadata_file(manager)
    return path.read_bytes() if path.is_file() else None


class _RecordingClient:
    """Fake GitHub client that records every call; no network."""

    def __init__(self, sha: str = "abc123") -> None:
        self.sha = sha
        self.calls: list[tuple] = []

    async def get_latest_commit_sha(self, repo, branch):
        self.calls.append(("get_latest_commit_sha", repo, branch))
        return self.sha

    async def get_tree(self, repo, branch, *, path_prefix="", glob="*.md", **kwargs):
        self.calls.append(("get_tree", repo, branch))
        return []

    async def compare_commits(self, repo, base, head):
        self.calls.append(("compare_commits", repo, base, head))
        return []

    async def download_file(self, repo, path, ref):
        self.calls.append(("download_file", repo, path, ref))
        return b""


@pytest.fixture(autouse=True)
def _llamaindex_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "mytutoros.services.rag.provider_binding.resolve_bound_provider",
        lambda base_dir, kb_name: "llamaindex",
    )


def _run_sync(manager: KnowledgeBaseManager, source: dict, client: _RecordingClient):
    return asyncio.run(
        sync_module.sync_source("kb", source, base_dir=str(manager.base_dir), client=client)
    )


def _assert_no_client_calls(client: _RecordingClient) -> None:
    assert client.calls == []


def _refusal_code(exc_info: pytest.ExceptionInfo) -> str:
    code = getattr(exc_info.value, "code", None)
    assert isinstance(code, str) and code, "refusal must carry a machine-readable code"
    assert type(exc_info.value).__name__ == "GitHubRepoNotAllowedError"
    return code


def test_allowed_repo_adds_and_syncs_with_fake_client(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, "acme/docs")
    manager = _make_manager(tmp_path)

    info = manager.add_github_source("kb", "acme/docs")
    assert info["repo"] == "acme/docs"
    assert [s["id"] for s in manager.get_github_sources("kb")] == [info["id"]]

    client = _RecordingClient()
    result = _run_sync(manager, info, client)

    assert result.ok is True
    assert result.error == ""
    assert client.calls and client.calls[0] == ("get_latest_commit_sha", "acme/docs", "main")


def test_foreign_repo_add_refused_without_store_or_http(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, "acme/docs")
    manager = _make_manager(tmp_path)
    before = _metadata_snapshot(manager)

    client = _RecordingClient()

    def _explode(*_args, **_kwargs):
        raise AssertionError("registration refusal must not open an HTTP client")

    monkeypatch.setattr("mytutoros.services.github_source.client.httpx.AsyncClient", _explode)
    monkeypatch.setattr("mytutoros.services.github_source.client.GitHubClient", lambda: client)

    with pytest.raises(Exception) as excinfo:  # noqa: B017 - class checked below
        manager.add_github_source("kb", "other/private")

    assert _refusal_code(excinfo) == "github_repo_not_allowlisted"
    assert ENV_VAR in str(excinfo.value)
    assert "other/private" in str(excinfo.value)
    assert _metadata_snapshot(manager) == before
    assert manager.get_github_sources("kb") == []
    _assert_no_client_calls(client)


def test_unset_allowlist_auth_on_refuses_registration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    before = _metadata_snapshot(manager)

    with pytest.raises(Exception) as excinfo:  # noqa: B017 - class checked below
        manager.add_github_source("kb", "acme/docs")

    assert _refusal_code(excinfo) == "github_repo_allowlist_not_configured"
    message = str(excinfo.value)
    assert ENV_VAR in message
    assert "restore" in message.lower()
    assert _metadata_snapshot(manager) == before
    assert manager.get_github_sources("kb") == []


def test_unset_allowlist_auth_on_refuses_sync_of_existing_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Seed an already-registered source while AUTH is off, as a pre-fix row.
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    source = manager.add_github_source("kb", "acme/docs")
    before = _metadata_snapshot(manager)

    _set_auth(monkeypatch, True)
    client = _RecordingClient()
    result = _run_sync(manager, source, client)

    assert result.ok is False
    assert result.error_code == "github_repo_allowlist_not_configured"
    assert ENV_VAR in result.error
    assert "restore" in result.error.lower()
    # Refused before the first client call and without mutating/deleting metadata.
    _assert_no_client_calls(client)
    assert _metadata_snapshot(manager) == before
    assert [s["id"] for s in manager.get_github_sources("kb")] == [source["id"]]


def test_unset_allowlist_auth_off_allows_registration_and_sync(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)

    source = manager.add_github_source("kb", "acme/docs")
    client = _RecordingClient()
    result = _run_sync(manager, source, client)

    assert result.ok is True
    assert client.calls[0] == ("get_latest_commit_sha", "acme/docs", "main")
    assert [s["id"] for s in manager.get_github_sources("kb")] == [source["id"]]


def test_org_wildcard_allows_owner_any_repo_and_refuses_other_org(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, "acme/*")
    manager = _make_manager(tmp_path)

    allowed = manager.add_github_source("kb", "acme/any-repo")
    assert allowed["repo"] == "acme/any-repo"

    client = _RecordingClient()
    _assert_no_client_calls(client)
    with pytest.raises(Exception) as excinfo:  # noqa: B017 - class checked below
        manager.add_github_source("kb", "other/private")

    assert _refusal_code(excinfo) == "github_repo_not_allowlisted"
    assert [s["id"] for s in manager.get_github_sources("kb")] == [allowed["id"]]
    _assert_no_client_calls(client)


@pytest.mark.parametrize(
    ("allowlist", "repo"),
    [
        ("acme/docs", "https://github.com/ACME/Docs.git"),
        ("ACME/Docs", "acme/docs"),
        ("acme/docs/", "https://github.com/Acme/Docs/"),
    ],
)
def test_case_and_url_normalization_match_allowlist(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, allowlist: str, repo: str
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, allowlist)
    manager = _make_manager(tmp_path)

    info = manager.add_github_source("kb", repo)
    assert info["repo"].lower() == "acme/docs"

    client = _RecordingClient()
    result = _run_sync(manager, info, client)
    assert result.ok is True
    assert client.calls[0][0] == "get_latest_commit_sha"


def test_unparseable_repo_refused_when_allowlist_enforced(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, "acme/docs")
    manager = _make_manager(tmp_path)
    before = _metadata_snapshot(manager)

    for bad_repo in ("not-a-repo", "https://github.com/acme/docs/extra", "acme"):
        with pytest.raises(Exception) as excinfo:  # noqa: B017 - class checked below
            manager.add_github_source("kb", bad_repo)
        assert _refusal_code(excinfo) == "github_repo_not_allowlisted"
        assert ENV_VAR in str(excinfo.value)

    assert _metadata_snapshot(manager) == before


def test_sync_rechecks_configured_allowlist_for_stored_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Register while unset + AUTH off (the carve-out), then configure an
    # allowlist that does not include the stored repo. Auth-off with a set
    # allowlist must still enforce at sync time for pre-existing rows.
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    source = manager.add_github_source("kb", "other/private")
    before = _metadata_snapshot(manager)

    monkeypatch.setenv(ENV_VAR, "acme/docs")
    client = _RecordingClient()
    result = _run_sync(manager, source, client)

    assert result.ok is False
    assert result.error_code == "github_repo_not_allowlisted"
    assert ENV_VAR in result.error
    _assert_no_client_calls(client)
    assert _metadata_snapshot(manager) == before
    assert [s["id"] for s in manager.get_github_sources("kb")] == [source["id"]]


def _run_background_cycle(manager: KnowledgeBaseManager, client: _RecordingClient) -> None:
    """Drive the real hourly cycle (``_sync_one_cycle``), not ``sync_source``."""
    service = GitHubSourceSyncService(
        base_dir=str(manager.base_dir),
        client=client,
        owner=local_admin_user(),
    )
    asyncio.run(service._sync_one_cycle())


def _seed_auth_off_source(manager: KnowledgeBaseManager, repo: str) -> dict:
    assert manager.list_knowledge_bases() == ["kb"]
    return manager.add_github_source("kb", repo)


def _assert_refusal_recorded(manager: KnowledgeBaseManager, source: dict, code: str) -> None:
    """The background cycle must persist the refusal, keeping the source row.

    Before the fix the hourly cycle only recorded a raised exception, while the
    allowlist refuses by *returning* ``SyncResult(ok=False)``; the source stayed
    at ``pending`` with no error, so a UI reader saw an idle source that had
    never actually been checked.
    """
    sources = manager.get_github_sources("kb")
    assert [s["id"] for s in sources] == [source["id"]], "refusal must not delete the source"
    (stored,) = sources
    assert stored["repo"] == source["repo"]
    assert stored["enabled"] is True
    assert stored["last_sync_status"] == "error"
    assert stored["last_sync_error"]
    assert ENV_VAR in stored["last_sync_error"]
    assert stored["last_synced_at"] == ""
    assert stored["last_synced_sha"] == ""
    # The refusal text is the same one the manual route surfaces for this code.
    manual = _run_sync(manager, source, _RecordingClient(sha="manual"))
    assert manual.ok is False
    assert manual.error_code == code
    assert stored["last_sync_error"] == manual.error


@pytest.mark.parametrize(
    ("auth_on", "allowlist", "expected_code"),
    [
        # AUTH on, allowlist unset: fails closed.
        (True, None, "github_repo_allowlist_not_configured"),
        # Allowlist configured but excluding the stored repo (AUTH off is when
        # such a row can be seeded; configured allowlists are enforced either way).
        (False, "acme/docs", "github_repo_not_allowlisted"),
    ],
)
def test_background_cycle_records_allowlist_refusal_without_http(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    auth_on: bool,
    allowlist: str | None,
    expected_code: str,
) -> None:
    # Seed an already-registered source as a pre-fix row (AUTH off, allowlist unset).
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    source = _seed_auth_off_source(manager, "other/private" if allowlist else "acme/docs")

    _set_auth(monkeypatch, auth_on)
    if allowlist is None:
        monkeypatch.delenv(ENV_VAR, raising=False)
    else:
        monkeypatch.setenv(ENV_VAR, allowlist)

    client = _RecordingClient()
    _run_background_cycle(manager, client)

    # Refused before the first client call: zero HTTP, refusal persisted, row kept.
    _assert_no_client_calls(client)
    _assert_refusal_recorded(manager, source, expected_code)


def test_background_cycle_records_success_after_refusal(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A recorded refusal must not stick: once the operator allowlists the repo,
    # the next cycle syncs and clears the error, leaving one source row.
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    source = _seed_auth_off_source(manager, "acme/docs")

    _set_auth(monkeypatch, True)
    monkeypatch.delenv(ENV_VAR, raising=False)
    refused = _RecordingClient()
    _run_background_cycle(manager, refused)
    _assert_no_client_calls(refused)
    assert manager.get_github_sources("kb")[0]["last_sync_status"] == "error"

    monkeypatch.setenv(ENV_VAR, "acme/docs")
    client = _RecordingClient(sha="def456")
    _run_background_cycle(manager, client)

    assert client.calls[0] == ("get_latest_commit_sha", "acme/docs", "main")
    sources = manager.get_github_sources("kb")
    assert [s["id"] for s in sources] == [source["id"]]
    (stored,) = sources
    assert stored["last_sync_status"] == "success"
    assert stored["last_sync_error"] is None
    assert stored["last_synced_sha"] == "def456"


def test_background_cycle_unchanged_sha_skips_without_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A legitimate skipped=True cycle (unchanged SHA) is not a failure and must
    # not be stamped "error" by the refusal handling.
    _set_auth(monkeypatch, True)
    monkeypatch.setenv(ENV_VAR, "acme/docs")
    manager = _make_manager(tmp_path)
    source = manager.add_github_source("kb", "acme/docs")
    manager.update_github_source_state(
        "kb",
        source["id"],
        last_synced_sha="abc123",
        last_synced_at="",
        last_sync_status="success",
        last_sync_error=None,
    )

    client = _RecordingClient(sha="abc123")
    _run_background_cycle(manager, client)

    assert client.calls == [("get_latest_commit_sha", "acme/docs", "main")]
    sources = manager.get_github_sources("kb")
    assert [s["id"] for s in sources] == [source["id"]]
    (stored,) = sources
    assert stored["last_sync_status"] == "success"
    assert stored["last_sync_error"] is None


def _route_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, manager):

    runtime_home = tmp_path / "runtime"
    settings_dir = runtime_home / "data" / "user" / "settings"
    settings_dir.mkdir(parents=True, exist_ok=True)
    (settings_dir / "main.yaml").write_text("system:\n  language: en\n", encoding="utf-8")
    monkeypatch.setenv("MYTUTOROS_HOME", str(runtime_home))
    import mytutoros.services.config as config_package
    from mytutoros.services.config import loader as config_loader

    monkeypatch.setattr(config_package, "PROJECT_ROOT", runtime_home)
    monkeypatch.setattr(config_loader, "PROJECT_ROOT", runtime_home)

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.api.routers import knowledge as knowledge_router

    monkeypatch.setattr(
        knowledge_router,
        "_writable_kb",
        lambda kb_name: (manager, kb_name, manager.base_dir),
    )
    app = FastAPI()
    app.include_router(knowledge_router.router, prefix="/api")
    return TestClient(app)


def test_add_github_source_route_returns_coded_error_envelope(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, True)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    before = _metadata_snapshot(manager)

    with _route_client(tmp_path, monkeypatch, manager) as client:
        response = client.post("/api/knowledge-bases/kb/github-source", json={"repo": "acme/docs"})

    assert response.status_code == 403
    detail = response.json()["detail"]
    assert detail["code"] == "github_repo_allowlist_not_configured"
    assert ENV_VAR in detail["message"]
    assert "restore" in detail["message"].lower()
    assert _metadata_snapshot(manager) == before


def test_sync_github_route_surfaces_error_code_without_client_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _set_auth(monkeypatch, False)
    monkeypatch.delenv(ENV_VAR, raising=False)
    manager = _make_manager(tmp_path)
    source = manager.add_github_source("kb", "acme/docs")
    before = _metadata_snapshot(manager)

    _set_auth(monkeypatch, True)
    recording = _RecordingClient()
    constructed = {"count": 0}

    def _client_factory():
        constructed["count"] += 1
        return recording

    monkeypatch.setattr(sync_module, "GitHubClient", _client_factory)

    with _route_client(tmp_path, monkeypatch, manager) as client:
        response = client.post("/api/knowledge-bases/kb/sync-github")

    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["source_id"] == source["id"]
    assert result["ok"] is False
    assert result["error_code"] == "github_repo_allowlist_not_configured"
    assert ENV_VAR in result["error"]
    assert "restore" in result["error"].lower()
    assert constructed["count"] == 0
    _assert_no_client_calls(recording)
    assert _metadata_snapshot(manager) == before
    assert [s["id"] for s in manager.get_github_sources("kb")] == [source["id"]]


def test_unset_allowlist_warns_once_per_process(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    allowlist = pytest.importorskip("mytutoros.services.github_source.allowlist")
    monkeypatch.setattr(allowlist, "_warned_auth_on_unset", False)
    monkeypatch.setattr(allowlist, "_warned_auth_off_unset", False)
    manager = _make_manager(tmp_path)

    _set_auth(monkeypatch, True)
    monkeypatch.delenv(ENV_VAR, raising=False)
    caplog.clear()
    for _ in range(2):
        with pytest.raises(Exception):  # noqa: B017 - refusal already asserted above
            manager.add_github_source("kb", "acme/docs")
    auth_on_warnings = [r for r in caplog.records if ENV_VAR in r.getMessage()]
    assert len(auth_on_warnings) == 1

    _set_auth(monkeypatch, False)
    caplog.clear()
    for repo in ("acme/one", "acme/two"):
        manager.add_github_source("kb", repo)
    auth_off_warnings = [r for r in caplog.records if ENV_VAR in r.getMessage()]
    assert len(auth_off_warnings) == 1
    assert "authentication" in auth_off_warnings[0].getMessage().lower()
