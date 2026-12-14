"""MCP OAuth: where the grant lives, and who is allowed to complete one.

A refresh token here authorises *a person's* account on a third-party service, so
the properties worth pinning are about isolation and about which callbacks may
finish a flow — not about the protocol, which is the SDK's.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import stat

import pytest

from mytutoros.services.mcp import oauth


@pytest.fixture(autouse=True)
def roots(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    from mytutoros.multi_user import paths

    admin_root = (tmp_path / "data").resolve()
    monkeypatch.setattr(paths, "ADMIN_WORKSPACE_ROOT", admin_root)
    monkeypatch.setattr(paths, "USERS_ROOT", admin_root / "users")
    monkeypatch.setattr(paths, "SYSTEM_ROOT", admin_root / "system")
    monkeypatch.setattr(paths, "_path_services", {})
    admin_root.mkdir(parents=True, exist_ok=True)
    return admin_root


def _token(access: str = "tok-1", refresh: str = "ref-1") -> object:
    from mcp.shared.auth import OAuthToken

    return OAuthToken(access_token=access, token_type="Bearer", refresh_token=refresh, scope="read")


async def _store(owner: str, server: str, access: str = "tok-1") -> None:
    await oauth.OwnerTokenStorage(owner, server).set_tokens(_token(access))


# ── where the grant lives ─────────────────────────────────────────────────


def test_the_store_is_outside_every_sandbox_mounted_tree(roots: Path) -> None:
    """The exec sandbox mounts the workspace roots; it never mounts data/system.

    A refresh token readable from a sandboxed shell is, in a multi-account
    deployment, readable by every other account.
    """
    asyncio.run(_store("u_ada", "notion"))
    path = oauth._store_path("u_ada", "notion")

    assert path.is_relative_to(roots / "system")
    assert not path.is_relative_to(roots / "users")
    assert not path.is_relative_to(roots / "user" / "workspace")


def test_the_store_file_is_owner_only(roots: Path) -> None:
    asyncio.run(_store("u_ada", "notion"))
    path = oauth._store_path("u_ada", "notion")

    assert stat.S_IMODE(path.stat().st_mode) == stat.S_IRUSR | stat.S_IWUSR
    assert stat.S_IMODE(path.parent.stat().st_mode) == stat.S_IRWXU


def test_one_accounts_grant_is_invisible_to_another(roots: Path) -> None:
    asyncio.run(_store("u_ada", "notion", access="ada-token"))

    assert oauth.oauth_state("u_bob", "notion").authorized is False
    bob = asyncio.run(oauth.OwnerTokenStorage("u_bob", "notion").get_tokens())
    assert bob is None


def test_two_servers_for_one_account_do_not_share_a_grant(roots: Path) -> None:
    asyncio.run(_store("u_ada", "notion", access="notion-token"))

    assert oauth.oauth_state("u_ada", "linear").authorized is False


@pytest.mark.parametrize("server", ["../escape", "a/b", "", ".hidden", "x" * 65])
def test_an_unsafe_server_name_cannot_address_a_file(server: str) -> None:
    """The name becomes a filename, exactly as in the static secret store."""
    with pytest.raises(ValueError, match="Unsafe"):
        oauth._store_path("u_ada", server)


def test_state_reports_presence_and_never_the_token(roots: Path) -> None:
    asyncio.run(_store("u_ada", "notion", access="super-secret"))

    state = oauth.oauth_state("u_ada", "notion")

    assert state.authorized is True
    assert state.scope == "read"
    assert "super-secret" not in repr(state)


def test_a_torn_store_reads_as_unauthorized(roots: Path) -> None:
    """Rather than failing every connect: this sends the account back through
    consent, which is recoverable."""
    asyncio.run(_store("u_ada", "notion"))
    oauth._store_path("u_ada", "notion").write_text("{ truncated", encoding="utf-8")

    assert oauth.oauth_state("u_ada", "notion").authorized is False


def test_a_token_and_a_client_registration_share_one_file(roots: Path) -> None:
    from mcp.shared.auth import OAuthClientInformationFull

    storage = oauth.OwnerTokenStorage("u_ada", "notion")
    asyncio.run(storage.set_tokens(_token()))
    asyncio.run(
        storage.set_client_info(
            OAuthClientInformationFull.model_validate(
                {
                    "client_id": "cid-1",
                    "redirect_uris": ["https://x.example/cb"],
                    "token_endpoint_auth_method": "client_secret_post",
                }
            )
        )
    )

    saved = json.loads(oauth._store_path("u_ada", "notion").read_text(encoding="utf-8"))
    assert saved["tokens"]["access_token"] == "tok-1"
    assert saved["client"]["client_id"] == "cid-1"
    # A refresh rotates the token without disturbing the registration.
    asyncio.run(storage.set_tokens(_token(access="tok-2")))
    saved = json.loads(oauth._store_path("u_ada", "notion").read_text(encoding="utf-8"))
    assert saved["tokens"]["access_token"] == "tok-2"
    assert saved["client"]["client_id"] == "cid-1"


def test_forget_drops_the_registration_with_the_tokens(roots: Path) -> None:
    """The registration belongs to the consent being discarded; reusing it would
    record a fresh consent against the old identity."""
    from mcp.shared.auth import OAuthClientInformationFull

    storage = oauth.OwnerTokenStorage("u_ada", "notion")
    asyncio.run(storage.set_tokens(_token()))
    asyncio.run(
        storage.set_client_info(
            OAuthClientInformationFull.model_validate(
                {"client_id": "cid-1", "redirect_uris": ["https://x.example/cb"]}
            )
        )
    )

    oauth.forget("u_ada", "notion")

    assert oauth.oauth_state("u_ada", "notion").authorized is False
    assert asyncio.run(storage.get_client_info()) is None


def test_forgetting_an_unsafe_name_is_a_no_op() -> None:
    oauth.forget("u_ada", "../escape")  # must not raise


# ── who may complete a flow ───────────────────────────────────────────────


def test_an_unknown_state_completes_nothing() -> None:
    """A forged or replayed callback must not be able to finish a consent."""
    assert oauth.complete_authorization("never-issued", "code-1") is False


def test_a_state_cannot_be_replayed(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _exercise() -> tuple[bool, bool]:
        loop = asyncio.get_running_loop()
        flow = oauth._PendingFlow(owner_id="u_ada", server="notion", result=loop.create_future())
        monkeypatch.setitem(oauth._PENDING, "state-1", flow)
        first = oauth.complete_authorization("state-1", "code-1")
        second = oauth.complete_authorization("state-1", "code-2")
        return first, second

    first, second = asyncio.run(_exercise())
    assert first is True
    assert second is False, "the second callback for one state must not win"


def test_completing_a_flow_hands_the_code_to_its_own_waiter() -> None:
    async def _exercise() -> tuple[str, str | None]:
        loop = asyncio.get_running_loop()
        flow = oauth._PendingFlow(owner_id="u_ada", server="notion", result=loop.create_future())
        oauth._PENDING["state-xyz"] = flow
        try:
            assert oauth.complete_authorization("state-xyz", "the-code") is True
            return await asyncio.wait_for(flow.result, timeout=1)
        finally:
            oauth._PENDING.pop("state-xyz", None)

    code, state = asyncio.run(_exercise())
    assert code == "the-code"
    assert state == "state-xyz"


# ── who may start one ─────────────────────────────────────────────────────


def test_the_non_interactive_form_refuses_to_open_a_consent() -> None:
    """A background reconnect has nobody in front of it. Blocking there would
    hang the connection task on a screen nothing will ever open.

    (That the refusal really reaches the caller through the SDK was verified
    against Notion's live server; here the rule itself is pinned.)"""
    redirect, callback = oauth.refusing_handlers("notion")

    with pytest.raises(oauth.AuthorizationRequired):
        asyncio.run(redirect("https://consent.example/authorize"))
    with pytest.raises(oauth.AuthorizationRequired):
        asyncio.run(callback())


def test_build_auth_produces_an_httpx_auth(roots: Path) -> None:
    import httpx

    auth = oauth.build_auth(
        server_url="https://mcp.example/mcp",
        server_name="notion",
        owner_id="u_ada",
        redirect_uri="https://app.example/cb",
    )
    assert isinstance(auth, httpx.Auth), "it attaches to the client the transport builds"


def test_the_refusal_names_the_server_that_needs_authorizing() -> None:
    exc = oauth.AuthorizationRequired("notion")
    assert exc.server_name == "notion"
    assert "notion" in str(exc)


def test_a_needs_auth_failure_is_not_classified_as_broken() -> None:
    """The store shows a Connect button for one and an error for the other."""
    from mytutoros.services.mcp.manager import _needs_authorization

    wrapped = ExceptionGroup("tg", [oauth.AuthorizationRequired("notion")])

    assert _needs_authorization(wrapped) is True
    assert _needs_authorization(ExceptionGroup("tg", [RuntimeError("500")])) is False


# ── the redirect URI ──────────────────────────────────────────────────────


def test_a_loopback_browsing_origin_is_honoured_without_configuration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The desktop app served on a local port keeps working with no config."""
    monkeypatch.delenv("MYTUTOROS_PUBLIC_URL", raising=False)

    assert oauth.oauth_redirect_uri("http://127.0.0.1:47010") == (
        f"http://127.0.0.1:47010{oauth.CALLBACK_PATH}"
    )
    assert oauth.oauth_redirect_uri("http://[::1]:47010") == (
        f"http://[::1]:47010{oauth.CALLBACK_PATH}"
    )


def test_a_remote_browsing_origin_without_a_public_url_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Audit #73: a request header must not pick where the code is delivered."""
    monkeypatch.delenv("MYTUTOROS_PUBLIC_URL", raising=False)

    with pytest.raises(oauth.OAuthPublicUrlError, match="MYTUTOROS_PUBLIC_URL"):
        oauth.oauth_redirect_uri("https://evil.example")


@pytest.mark.parametrize(
    "configured",
    [
        "tutor.example.edu",
        "ftp://tutor.example.edu",
        "https://user:pass@tutor.example.edu",
        "https://tutor.example.edu/?next=1",
        "https://tutor.example.edu/#fragment",
    ],
)
def test_a_configured_public_url_must_be_an_absolute_http_origin(
    monkeypatch: pytest.MonkeyPatch, configured: str
) -> None:
    monkeypatch.setenv("MYTUTOROS_PUBLIC_URL", configured)

    with pytest.raises(oauth.OAuthPublicUrlError, match="MYTUTOROS_PUBLIC_URL"):
        oauth.oauth_redirect_uri("http://127.0.0.1:47010")


def test_no_origin_and_no_config_uses_the_fixed_loopback_default(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("MYTUTOROS_PUBLIC_URL", raising=False)

    assert oauth.oauth_redirect_uri() == (f"{oauth._DEFAULT_PUBLIC_URL}{oauth.CALLBACK_PATH}")


def test_a_configured_path_prefix_is_kept_and_normalised(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MYTUTOROS_PUBLIC_URL", "https://public.example/tutor/")

    assert oauth.oauth_redirect_uri("https://evil.example") == (
        f"https://public.example/tutor{oauth.CALLBACK_PATH}"
    )


def test_an_operator_who_states_the_public_url_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    """A reverse proxy terminates on a hostname the app never sees."""
    monkeypatch.setenv("MYTUTOROS_PUBLIC_URL", "https://public.example/")

    assert oauth.oauth_redirect_uri("http://internal:8001") == (
        f"https://public.example{oauth.CALLBACK_PATH}"
    )


def test_the_client_registration_declares_exactly_one_redirect(monkeypatch) -> None:
    monkeypatch.setenv("MYTUTOROS_PUBLIC_URL", "https://x.example")
    metadata = oauth.client_metadata(oauth.oauth_redirect_uri("https://evil.example"))

    assert [str(uri) for uri in metadata.redirect_uris] == [
        f"https://x.example{oauth.CALLBACK_PATH}"
    ]
    assert "refresh_token" in metadata.grant_types, "without it every session needs re-consent"
    assert metadata.client_name == "MyTutorOS"


# -- the callback binding (audit #74) ---------------------------------------


def test_each_flow_gets_its_own_cookie_name() -> None:
    assert oauth.binding_cookie_name("state-a").startswith("mtos_oauth_")
    assert oauth.binding_cookie_name("state-a") != oauth.binding_cookie_name("state-b")


def test_the_binding_is_bound_to_one_state() -> None:
    value = oauth.binding_value("state-a")

    assert oauth.verify_binding("state-a", value) is True
    assert oauth.verify_binding("state-b", value) is False
    assert oauth.verify_binding("state-a", "") is False
    assert oauth.verify_binding("", value) is False


def test_an_unverified_callback_leaves_the_flow_for_its_owner() -> None:
    """A missing or wrong cookie must not consume the flow."""

    async def run() -> None:
        loop = asyncio.get_running_loop()
        flow = oauth._PendingFlow(owner_id="u_ada", server="notion", result=loop.create_future())
        oauth._PENDING["state-arm"] = flow
        try:
            assert oauth.verify_binding("state-arm", "") is False
            assert oauth.verify_binding("state-arm", "0" * 64) is False
            assert "state-arm" in oauth._PENDING, "a mismatch cannot cancel the flow"

            assert oauth.complete_authorization("state-arm", "code-1") is True
            assert await flow.result == ("code-1", "state-arm")
            assert "state-arm" not in oauth._PENDING
        finally:
            oauth._PENDING.pop("state-arm", None)

    asyncio.run(run())


def test_discarding_ends_a_flow_so_a_replay_completes_nothing() -> None:
    async def run() -> None:
        loop = asyncio.get_running_loop()
        flow = oauth._PendingFlow(owner_id="u_ada", server="notion", result=loop.create_future())
        oauth._PENDING["state-gone"] = flow
        try:
            assert oauth.discard_authorization("state-gone") is True
            assert await flow.result == ("", "state-gone")
            assert oauth.complete_authorization("state-gone", "code") is False
        finally:
            oauth._PENDING.pop("state-gone", None)

    asyncio.run(run())
