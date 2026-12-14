import multiprocessing
from pathlib import Path
import threading

from mytutoros.multi_user import identity, paths
from mytutoros.multi_user.context import reset_current_user, set_current_user
from mytutoros.multi_user.models import CurrentUser, UserScope
from mytutoros.services.path_service import get_path_service


def _hold_users_file_lock(path: str, ready, release) -> None:
    from mytutoros.multi_user.identity import _users_write_lock

    with _users_write_lock(Path(path)):
        ready.set()
        assert release.wait(10)


def _wait_for_users_file_lock(path: str, attempting, acquired) -> None:
    from mytutoros.multi_user.identity import _users_write_lock

    attempting.set()
    with _users_write_lock(Path(path)):
        acquired.set()


def test_users_file_lock_serializes_processes(tmp_path):
    context = multiprocessing.get_context("spawn")
    ready = context.Event()
    release = context.Event()
    attempting = context.Event()
    acquired = context.Event()
    path = str(tmp_path / "users.json")
    holder = context.Process(target=_hold_users_file_lock, args=(path, ready, release))
    contender = context.Process(target=_wait_for_users_file_lock, args=(path, attempting, acquired))
    try:
        holder.start()
        assert ready.wait(10)
        contender.start()
        assert attempting.wait(10)
        assert not acquired.wait(0.2)
        release.set()
        assert acquired.wait(10)
    finally:
        release.set()
        for process in (holder, contender):
            if process.pid is None:
                continue
            process.join(timeout=10)
            if process.is_alive():
                process.terminate()
                process.join(timeout=10)
    assert holder.exitcode == 0
    assert contender.exitcode == 0


def test_save_user_waits_for_the_process_lock(mu_isolated_root):
    """The first-admin decision must be serialized across processes (audit #32)."""
    users_file = identity.USERS_FILE
    context = multiprocessing.get_context("spawn")
    ready = context.Event()
    release = context.Event()
    done = threading.Event()
    result = {}
    holder = context.Process(target=_hold_users_file_lock, args=(str(users_file), ready, release))

    def register():
        result["record"] = identity.save_user("first", "$2b$12$placeholder")
        done.set()

    worker = threading.Thread(target=register)
    try:
        holder.start()
        assert ready.wait(10)
        worker.start()
        # The child holds the file lock: save_user must not finish the
        # read-modify-write until that cross-process lock is released.
        assert not done.wait(0.2)
        release.set()
        assert done.wait(10)
    finally:
        release.set()
        if holder.pid is not None:
            holder.join(timeout=10)
            if holder.is_alive():
                holder.terminate()
                holder.join(timeout=10)
        worker.join(timeout=10)
    assert holder.exitcode == 0
    assert result["record"]["role"] == "admin"
    assert "first" in identity.load_users()


def test_identity_migrates_legacy_users_with_stable_uid(tmp_path, monkeypatch):
    legacy = tmp_path / "data" / "user" / "auth_users.json"
    legacy.parent.mkdir(parents=True)
    legacy.write_text('{"alice":{"hash":"h1","role":"admin","created_at":"t"},"bob":"h2"}')
    users_file = tmp_path / "data" / "system" / "auth" / "users.json"

    monkeypatch.setattr(identity, "USERS_FILE", users_file)
    monkeypatch.setattr(identity, "LEGACY_USERS_FILE", legacy)

    users = identity.load_users()

    assert users["alice"]["id"].startswith("u_")
    assert users["alice"]["role"] == "admin"
    assert users["bob"]["role"] == "user"
    assert users_file.exists()


def test_path_service_uses_current_user_scope(tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "ensure_user_workspace", lambda _uid: tmp_path)
    user_root = tmp_path / "data" / "users" / "u_alice"
    user = CurrentUser(
        id="u_alice",
        username="alice",
        role="user",
        scope=UserScope(kind="user", user_id="u_alice", root=user_root),
    )

    token = set_current_user(user)
    try:
        service = get_path_service()
        assert service.workspace_root == user_root.resolve()
        assert service.get_chat_history_db() == user_root.resolve() / "user" / "chat_history.db"
        assert service.get_knowledge_bases_root() == user_root.resolve() / "knowledge_bases"
    finally:
        reset_current_user(token)


def test_legacy_multi_user_tree_migrates_into_data(tmp_path, monkeypatch):
    legacy = tmp_path / "multi-user"
    (legacy / "_system" / "auth").mkdir(parents=True)
    (legacy / "_system" / "auth" / "users.json").write_text("{}")
    (legacy / "u_alice" / "user").mkdir(parents=True)
    (legacy / "u_alice" / "user" / "chat_history.db").write_text("x")

    users_root = tmp_path / "data" / "users"
    system_root = tmp_path / "data" / "system"
    monkeypatch.setattr(paths, "LEGACY_MULTI_USER_ROOT", legacy)
    monkeypatch.setattr(paths, "USERS_ROOT", users_root)
    monkeypatch.setattr(paths, "SYSTEM_ROOT", system_root)
    monkeypatch.setattr(paths, "_legacy_migration_done", False)

    paths.migrate_legacy_multi_user_tree()

    assert (system_root / "auth" / "users.json").read_text() == "{}"
    assert (users_root / "u_alice" / "user" / "chat_history.db").read_text() == "x"
    assert not legacy.exists()


def test_legacy_migration_never_overwrites_existing_targets(tmp_path, monkeypatch):
    legacy = tmp_path / "multi-user"
    (legacy / "u_alice").mkdir(parents=True)
    (legacy / "u_alice" / "old.txt").write_text("legacy")
    (legacy / "u_bob").mkdir(parents=True)
    (legacy / "u_bob" / "data.txt").write_text("bob")

    users_root = tmp_path / "data" / "users"
    (users_root / "u_alice").mkdir(parents=True)
    (users_root / "u_alice" / "new.txt").write_text("current")

    monkeypatch.setattr(paths, "LEGACY_MULTI_USER_ROOT", legacy)
    monkeypatch.setattr(paths, "USERS_ROOT", users_root)
    monkeypatch.setattr(paths, "SYSTEM_ROOT", tmp_path / "data" / "system")
    monkeypatch.setattr(paths, "_legacy_migration_done", False)

    paths.migrate_legacy_multi_user_tree()

    # Existing target untouched; the colliding legacy dir stays for manual
    # reconciliation while non-colliding siblings still migrate.
    assert (users_root / "u_alice" / "new.txt").read_text() == "current"
    assert (legacy / "u_alice" / "old.txt").read_text() == "legacy"
    assert (users_root / "u_bob" / "data.txt").read_text() == "bob"
    assert legacy.exists()
