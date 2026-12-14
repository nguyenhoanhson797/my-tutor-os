"""Owner-only ACLs for secret files on Windows (audit #69).

The oracle is the operating system: each arm re-reads the DACL with
``GetNamedSecurityInfoW`` and requires exactly one explicit ACE, for the
current account, on a descriptor with inheritance disabled. On POSIX the mode
bits must stay exactly as they were.

This file lives under ``tests/platform`` because that is a directory the PR
jobs execute; under ``tests/utils`` the original version of these arms ran in
no PR job at all (item 403).
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import stat
import sys

import pytest

from mytutoros.utils.windows_acl import current_user_sid_string

win32_only = pytest.mark.skipif(
    sys.platform != "win32", reason="Windows DACLs are not modelled elsewhere"
)
posix_only = pytest.mark.skipif(
    os.name != "posix", reason="POSIX permission bits are not modelled on Windows"
)

_SE_DACL_PROTECTED = 0x1000
_ACCESS_ALLOWED_ACE_TYPE = 0


def _dacl(path: Path) -> tuple[bool, list[str]]:
    """(inheritance protected, allowed-ACE SIDs) straight from the OS."""
    advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class AclSizeInformation(ctypes.Structure):
        _fields_ = [
            ("AceCount", wintypes.DWORD),
            ("AclBytesInUse", wintypes.DWORD),
            ("AclBytesFree", wintypes.DWORD),
        ]

    class AceHeader(ctypes.Structure):
        _fields_ = [
            ("AceType", ctypes.c_ubyte),
            ("AceFlags", ctypes.c_ubyte),
            ("AceSize", wintypes.WORD),
        ]

    advapi32.GetNamedSecurityInfoW.argtypes = [
        wintypes.LPCWSTR,
        ctypes.c_int,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi32.GetNamedSecurityInfoW.restype = wintypes.DWORD
    advapi32.GetSecurityDescriptorControl.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.WORD),
        ctypes.POINTER(wintypes.DWORD),
    ]
    advapi32.GetSecurityDescriptorControl.restype = wintypes.BOOL
    advapi32.GetAclInformation.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_int,
    ]
    advapi32.GetAclInformation.restype = wintypes.BOOL
    advapi32.GetAce.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_void_p),
    ]
    advapi32.GetAce.restype = wintypes.BOOL
    advapi32.ConvertSidToStringSidW.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(wintypes.LPWSTR),
    ]
    advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL
    kernel32.LocalFree.argtypes = [wintypes.HLOCAL]

    descriptor = ctypes.c_void_p()
    dacl = ctypes.c_void_p()
    result = advapi32.GetNamedSecurityInfoW(
        str(path),
        1,  # SE_FILE_OBJECT
        0x4,  # DACL_SECURITY_INFORMATION
        None,
        None,
        ctypes.byref(dacl),
        None,
        ctypes.byref(descriptor),
    )
    assert result == 0, f"GetNamedSecurityInfoW({path}) failed with {result}"
    try:
        control = wintypes.WORD()
        revision = wintypes.DWORD()
        assert advapi32.GetSecurityDescriptorControl(
            descriptor, ctypes.byref(control), ctypes.byref(revision)
        )
        protected = bool(control.value & _SE_DACL_PROTECTED)
        size = AclSizeInformation()
        assert advapi32.GetAclInformation(
            dacl,
            ctypes.byref(size),
            ctypes.sizeof(size),
            2,  # AclSizeInformation
        )
        sids: list[str] = []
        for index in range(size.AceCount):
            ace = ctypes.c_void_p()
            assert advapi32.GetAce(dacl, index, ctypes.byref(ace))
            header = ctypes.cast(ace, ctypes.POINTER(AceHeader)).contents
            if header.AceType != _ACCESS_ALLOWED_ACE_TYPE:
                continue
            sid = wintypes.LPWSTR()
            assert advapi32.ConvertSidToStringSidW(
                ctypes.c_void_p(ace.value + ctypes.sizeof(AceHeader) + 4),
                ctypes.byref(sid),
            )
            sids.append(sid.value or "")
            kernel32.LocalFree(sid)
        return protected, sids
    finally:
        kernel32.LocalFree(descriptor)


def _assert_owner_only(path: Path) -> None:
    protected, sids = _dacl(path)
    assert protected is True, f"{path} still inherits its parent's ACEs"
    assert sids == [current_user_sid_string()], f"{path} grants {sids}"


@win32_only
def test_write_secret_text_hardens_the_file_before_the_first_byte(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The DACL must be in place while the secret is being written, not after."""
    from mytutoros.utils import secret_files

    seen: dict[str, object] = {}
    real_fdopen = os.fdopen
    target = tmp_path / "private" / "token.txt"

    class Proxy:
        def __init__(self, handle, path):
            self._handle = handle
            self._path = path

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return self._handle.__exit__(*exc)

        def __getattr__(self, name):
            return getattr(self._handle, name)

        def write(self, data):
            seen["acl"] = _dacl(self._path)
            return self._handle.write(data)

    monkeypatch.setattr(
        secret_files.os,
        "fdopen",
        lambda fd, *a, **kw: Proxy(real_fdopen(fd, *a, **kw), target),
    )
    secret_files.write_secret_text(target, "secret")

    assert seen["acl"] == (True, [current_user_sid_string()])
    assert target.read_text(encoding="utf-8") == "secret"


@win32_only
def test_write_secret_text_hardens_the_parent_directory(tmp_path: Path) -> None:
    from mytutoros.utils.secret_files import write_secret_text

    target = tmp_path / "user" / "private" / "openai-codex" / "token.txt"
    write_secret_text(target, "secret")

    _assert_owner_only(target)
    _assert_owner_only(target.parent)


@win32_only
def test_an_existing_permissive_directory_is_hardened_on_next_use(tmp_path: Path) -> None:
    from mytutoros.utils.secret_files import ensure_private_directory

    directory = tmp_path / "private"
    directory.mkdir()
    protected_before, _ = _dacl(directory)
    assert protected_before is False, "precondition: a fresh directory inherits"

    ensure_private_directory(directory, strict=True)

    _assert_owner_only(directory)


@win32_only
def test_codex_store_writes_owner_only_directories_and_files(tmp_path: Path) -> None:
    from mytutoros.services.codex_auth.contracts import CodexCredentials
    from mytutoros.services.codex_auth.storage import CodexCredentialStore

    store = CodexCredentialStore(tmp_path / "user")
    credentials = CodexCredentials(
        schema_version=1,
        access_token="access-secret",
        refresh_token="refresh-secret",
        id_token="id-secret",
        account_id="account-123",
        expires_at=2_000_000_000,
        generation=0,
    )
    store.commit_credentials(credentials, expected_generation=0)

    private = tmp_path / "user" / "private"
    root = private / "openai-codex"
    for directory in (private, root):
        _assert_owner_only(directory)
    for name in ("credentials.v1.json", "state.v1.json"):
        _assert_owner_only(root / name)


@win32_only
def test_codex_store_hardens_its_temp_file_before_writing_secrets(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.services.codex_auth import storage as storage_module
    from mytutoros.services.codex_auth.contracts import CodexCredentials

    seen: dict[str, object] = {}
    real_dump = storage_module.json.dump

    root = tmp_path / "user" / "private" / "openai-codex"

    def spying_dump(payload, handle, **kwargs):
        temps = list(root.glob(".*.tmp"))
        assert len(temps) == 1, "the atomic writer must have one open temp file"
        seen["acl"] = _dacl(temps[0])
        return real_dump(payload, handle, **kwargs)

    monkeypatch.setattr(storage_module.json, "dump", spying_dump)
    store = storage_module.CodexCredentialStore(tmp_path / "user")
    store.commit_credentials(
        CodexCredentials(
            schema_version=1,
            access_token="access-secret",
            refresh_token="refresh-secret",
            id_token="id-secret",
            account_id="account-123",
            expires_at=2_000_000_000,
            generation=0,
        ),
        expected_generation=0,
    )

    assert seen["acl"] == (True, [current_user_sid_string()])


@win32_only
def test_an_existing_permissive_credential_file_is_hardened_on_next_use(
    tmp_path: Path,
) -> None:
    from mytutoros.services.codex_auth.storage import CodexCredentialStore

    store = CodexCredentialStore(tmp_path / "user")
    store.root.mkdir(parents=True)
    store.credentials_path.write_text('{"schema_version": 1}', encoding="utf-8")
    protected_before, _ = _dacl(store.credentials_path)
    assert protected_before is False, "precondition: a file written before the fix inherits"

    store.current_generation()

    _assert_owner_only(store.credentials_path)


@posix_only
def test_posix_modes_are_unchanged(tmp_path: Path) -> None:
    from mytutoros.utils.secret_files import SECRET_DIR_MODE, SECRET_FILE_MODE, write_secret_text

    target = tmp_path / "private" / "token.txt"
    write_secret_text(target, "secret")

    assert stat.S_IMODE(target.stat().st_mode) == SECRET_FILE_MODE
    assert stat.S_IMODE(target.parent.stat().st_mode) == SECRET_DIR_MODE


def _system_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    from mytutoros.multi_user import paths

    root = (tmp_path / "data" / "system").resolve()
    monkeypatch.setattr(paths, "SYSTEM_ROOT", root)
    monkeypatch.setattr(paths, "ADMIN_WORKSPACE_ROOT", (tmp_path / "data").resolve())
    monkeypatch.setattr(paths, "USERS_ROOT", (tmp_path / "data" / "users").resolve())
    return root


@win32_only
def test_copilot_store_writes_owner_only_directories_and_files(tmp_path: Path) -> None:
    from mytutoros.services.github_copilot_storage import GitHubCopilotStorage, GitHubToken

    store = GitHubCopilotStorage(tmp_path / "user")
    store.save(GitHubToken(access="copilot-secret", expires=2_000_000_000))

    _assert_owner_only(tmp_path / "user" / "private")
    _assert_owner_only(store.root)
    _assert_owner_only(store.credentials_path)


@win32_only
def test_a_preexisting_copilot_file_is_hardened_on_load(tmp_path: Path) -> None:
    from mytutoros.services.github_copilot_storage import GitHubCopilotStorage

    store = GitHubCopilotStorage(tmp_path / "user")
    store.root.mkdir(parents=True)
    store.credentials_path.write_text(
        '{"schema_version": 1, "access": "old-secret", "expires": 2000000000,'
        ' "account_id": "acct"}',
        encoding="utf-8",
    )
    protected_before, _ = _dacl(store.credentials_path)
    assert protected_before is False, "precondition: a pre-fix file inherits its parent DACL"

    token = store.load()

    assert token is not None and token.access == "old-secret"
    _assert_owner_only(store.credentials_path)


@win32_only
def test_mcp_secret_store_is_owner_only(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.multi_user.paths import owner_secrets_dir
    from mytutoros.services.mcp.secrets import store_secrets

    _system_root(tmp_path, monkeypatch)
    store_secrets("u_ada", "notion", {"api_key": "sk-live-1"})

    private = owner_secrets_dir("u_ada") / "private"
    _assert_owner_only(private)
    _assert_owner_only(private / "mcp")
    _assert_owner_only(private / "mcp" / "notion.json")


@win32_only
def test_mcp_oauth_store_is_owner_only(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.multi_user.paths import owner_secrets_dir
    from mytutoros.services.mcp import oauth as oauth_module

    _system_root(tmp_path, monkeypatch)
    oauth_module._write("u_ada", "notion", {"access_token": "oauth-secret"})

    path = oauth_module._store_path("u_ada", "notion")
    _assert_owner_only(owner_secrets_dir("u_ada") / "private")
    _assert_owner_only(path.parent)
    _assert_owner_only(path)
    assert oauth_module._read("u_ada", "notion")["access_token"] == "oauth-secret"
    _assert_owner_only(path)


@win32_only
def test_invidious_store_is_owner_only(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.multi_user.paths import owner_secrets_dir
    from mytutoros.video_learning.invidious_account_storage import (
        account_path,
        asset_dir,
        pending_dir,
        write_private_json,
    )

    _system_root(tmp_path, monkeypatch)
    directory = asset_dir("u_ada")
    pending = pending_dir("u_ada")
    target = account_path("u_ada")
    write_private_json(target, {"refresh_token": "invidious-secret"})

    _assert_owner_only(owner_secrets_dir("u_ada") / "private")
    _assert_owner_only(directory)
    _assert_owner_only(pending)
    _assert_owner_only(target)
