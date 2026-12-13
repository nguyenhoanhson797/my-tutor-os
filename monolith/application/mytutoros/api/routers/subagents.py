"""Subagent connections API.

Backs the "My Agents → connected agents" feature: detect which local agent CLIs
or configured remote backends are usable, connect one as a pointer KB the chat
composer can select, and configure the consult budget. Connections are
stored as ``type: subagent`` knowledge bases (per-user, via the KB manager), so
they ride the same selection/persistence path as the other connected KB types —
the subagent capability drives them live, nothing is indexed.

Local CLIs run on the host with the host user's credentials; remote backends
use deployment-wide server configuration. Detection is therefore machine-
global. Unavailable runtimes are not offered by the connection UI. Creating
or messaging a local-CLI connection and syncing its catalog are admin-only
(security audit F-4d82c784b2/F-869cf5ec34); remote backends keep the
knowledge-module gate.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from mytutoros.api.routers.auth import (
    AUTH_ENABLED,
    TokenPayload,
    require_admin,
    require_auth,
)
from mytutoros.multi_user.knowledge_access import account_kb_manager
from mytutoros.services.subagent import (
    detect_all,
    list_backend_kinds,
    load_subagent_settings,
    may_drive_local_cli,
    save_subagent_settings,
    settings_from_dict,
)

logger = logging.getLogger(__name__)
router = APIRouter()


def _is_admin_caller(caller: TokenPayload | None) -> bool:
    """Whether this caller may drive a host CLI. Thin delegate to the
    canonical predicate (slice 1c): semantics unchanged — with AUTH
    disabled every request is the synthetic local admin (the single-user
    desktop owner flow), so the gate is open exactly there. This router's
    own ``AUTH_ENABLED`` module value is passed through so existing patch
    points keep working."""
    return may_drive_local_cli(caller, auth_enabled=AUTH_ENABLED)


def _require_admin_for_local_cli(backend, caller: TokenPayload | None) -> None:
    """403 for a non-admin using a local-CLI connection (audit F-4d82c784b2).

    Remote backends keep the knowledge-module gate; only host CLIs — which
    run with the host user's credentials and filesystem — are admin-only.
    """
    if backend is None or not getattr(backend, "local_cli", True):
        return
    if _is_admin_caller(caller):
        return
    raise HTTPException(status_code=403, detail="Admin access required")


def _caller_workspace_root() -> Path:
    from mytutoros.multi_user.paths import get_account_path_service

    return Path(get_account_path_service().user_data_dir()).resolve()


def _assert_cwd_confined(resolved: Path) -> None:
    """Jail a non-admin caller's connection cwd to their own workspace.

    Defense in depth behind the admin gate (which already refuses non-admin
    local-CLI use outright): the stored cwd stays inside the caller's account
    data, or an operator-configured link root, even if the gate is ever
    narrowed. Admins are exempt - their connections are the host owner's own
    machine. The plain existence check (``assert_path_allowed``) always
    applies to everyone; this confinement check is the non-admin jail.
    """
    from mytutoros.services.rag.linked_kb import allowed_link_roots

    roots = [_caller_workspace_root(), *allowed_link_roots()]
    if not any(resolved == root or root in resolved.parents for root in roots):
        raise ValueError("This folder is outside your workspace.")


class ConnectSubagentRequest(BaseModel):
    name: str
    agent_kind: str
    cwd: str = ""


class SubagentSettingsPayload(BaseModel):
    consult_budget: int | None = None
    backends: dict[str, dict] | None = Field(default=None)


class SubagentMessageRequest(BaseModel):
    chat_session_id: str = ""
    message: str


@router.get("/detect")
async def detect_subagents():
    """Report which local and remote agent backends are usable."""
    detections = await detect_all()
    return {"backends": [d.to_dict() for d in detections]}


@router.get("/backends/options")
async def backend_options():
    """Synced model + reasoning-effort options per backend (settings page sync)."""
    from mytutoros.services.subagent.models import list_backend_options

    options = await list_backend_options()
    return {"backends": [o.to_dict() for o in options]}


@router.post("/backends/{kind}/sync", dependencies=[Depends(require_admin)])
async def sync_backend(kind: str):
    """Re-pull one backend's model catalog (the settings "sync" button).

    For Claude Code this scrapes its ``/model`` TUI live and caches the result;
    for Codex it captures ``codex debug models`` into the product cache.
    """
    from mytutoros.services.subagent import get_backend
    from mytutoros.services.subagent.models import sync_backend_options

    backend = get_backend(kind)
    if backend is None or not getattr(backend, "local_cli", True):
        # Only local CLIs have a model catalog to sync; partners run their own.
        raise HTTPException(status_code=400, detail=f"Unknown agent kind: {kind!r}")
    options = await sync_backend_options(kind)
    return options.to_dict()


@router.get("/connections")
async def list_connections():
    """List the current user's connected subagents."""
    from mytutoros.modules.catalog import require_module

    require_module("knowledge")
    from mytutoros.knowledge.kb_types import SUBAGENT_KB_TYPE

    manager = account_kb_manager()
    connections = []
    for name in manager.list_knowledge_bases():
        meta = manager.get_metadata(name)
        if not isinstance(meta, dict) or meta.get("type") != SUBAGENT_KB_TYPE:
            continue
        if meta.get("agent_kind") == "partner":
            continue
        connections.append(
            {
                "name": name,
                "agent_kind": meta.get("agent_kind", ""),
                "cwd": meta.get("cwd", ""),
                "partner_id": meta.get("partner_id", ""),
                "description": meta.get("description", ""),
                "created_at": meta.get("created_at"),
                "updated_at": meta.get("updated_at"),
            }
        )
    return {"connections": connections}


@router.post("/connections")
async def create_connection(
    payload: ConnectSubagentRequest,
    caller: TokenPayload | None = Depends(require_auth),
):
    """Connect a local or remote subagent as a selectable KB.

    A local CLI executes on the host as the app user, so creating one is
    admin-only (audit F-4d82c784b2); a non-admin cwd is additionally jailed
    to the caller's workspace before that gate is evaluated.
    """
    name = (payload.name or "").strip()
    agent_kind = (payload.agent_kind or "").strip()
    if not name or not agent_kind:
        raise HTTPException(status_code=400, detail="Both name and agent_kind are required.")
    if agent_kind == "partner" or agent_kind not in list_backend_kinds():
        raise HTTPException(status_code=400, detail=f"Unknown agent kind: {agent_kind!r}")

    resolved_cwd = ""
    from mytutoros.services.subagent import get_backend

    backend = get_backend(agent_kind)
    raw_cwd = (payload.cwd or "").strip()
    if raw_cwd and backend is not None and getattr(backend, "local_cli", True):
        try:
            from mytutoros.services.rag.linked_kb import assert_path_allowed

            # allow_unlisted: the linking allowlist's fail-closed default is
            # for KB linking; here the non-admin jail is _assert_cwd_confined
            # below (workspace + configured roots), so keep the plain
            # existence/optional-jail resolution for cwd selection.
            resolved = assert_path_allowed(raw_cwd, allow_unlisted=True)
            if not _is_admin_caller(caller):
                _assert_cwd_confined(resolved)
            resolved_cwd = str(resolved)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    _require_admin_for_local_cli(backend, caller)

    from mytutoros.modules.catalog import require_module

    require_module("knowledge")
    try:
        manager = account_kb_manager()
        entry = manager.register_subagent_connection(name, agent_kind, cwd=resolved_cwd)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # pragma: no cover - defensive
        logger.error("Error connecting subagent: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "status": "connected",
        "name": name,
        "agent_kind": entry["agent_kind"],
        "cwd": entry["cwd"],
        "partner_id": entry.get("partner_id", ""),
    }


@router.delete("/connections/{name}")
async def delete_connection(name: str):
    """Disconnect a subagent (removes the pointer KB; touches no files)."""
    from mytutoros.modules.catalog import require_module

    require_module("knowledge")
    from mytutoros.knowledge.kb_types import SUBAGENT_KB_TYPE

    manager = account_kb_manager()
    meta = manager.get_metadata(name)
    if not isinstance(meta, dict) or meta.get("type") != SUBAGENT_KB_TYPE:
        raise HTTPException(status_code=404, detail=f"No connected subagent named {name!r}.")
    try:
        manager.delete_knowledge_base(name, confirm=True)
    except Exception as exc:  # pragma: no cover - defensive
        logger.error("Error disconnecting subagent: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    # Drop any remembered live-session ids for this connection.
    from mytutoros.services.subagent.sessions import forget_connection

    forget_connection(name)
    return {"status": "disconnected", "name": name}


def _ndjson(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False) + "\n"


@router.post("/connections/{name}/message")
async def message_connection(
    name: str,
    payload: SubagentMessageRequest,
    caller: TokenPayload | None = Depends(require_auth),
):
    """Send a message straight to a connected subagent and stream its run.

    This is the sidebar's "talk to the agent directly" path: it resumes the same
    live session MyTutorOS consults (shared via the cross-turn registry, keyed by
    chat session + connection), so the agent keeps full context. Streams the
    native run as newline-delimited JSON, in the same channel shape the chat WS
    uses, so the sidebar transcript renders it identically.
    """
    message = (payload.message or "").strip()
    if not message:
        raise HTTPException(status_code=400, detail="A non-empty 'message' is required.")

    from mytutoros.modules.catalog import require_module

    require_module("knowledge")
    from mytutoros.knowledge.kb_types import SUBAGENT_KB_TYPE

    manager = account_kb_manager()
    meta = manager.get_metadata(name)
    if not isinstance(meta, dict) or meta.get("type") != SUBAGENT_KB_TYPE:
        raise HTTPException(status_code=404, detail=f"No connected subagent named {name!r}.")

    from mytutoros.services.subagent import get_backend
    from mytutoros.services.subagent.sessions import get_session, remember_session, session_key

    kind = str(meta.get("agent_kind") or "")
    cwd = str(meta.get("cwd") or "")
    partner_id = str(meta.get("partner_id") or "")
    backend = get_backend(kind)
    if backend is None:
        raise HTTPException(status_code=400, detail=f"Unknown agent kind: {kind!r}")

    # Messaging a local CLI drives the host agent directly (audit
    # F-4d82c784b2): admin-only, whatever permission mode is stored. The
    # mode refusal for non-admins is subsumed by this gate on this router.
    _require_admin_for_local_cli(backend, caller)

    config = load_subagent_settings().backend(kind)
    skey = session_key(payload.chat_session_id, name) if payload.chat_session_id else ""
    resume_id = get_session(skey) if skey else None

    async def event_stream():
        queue: asyncio.Queue = asyncio.Queue()

        async def on_event(event) -> None:
            await queue.put(("event", event))

        async def run() -> None:
            try:
                res = await backend.consult(
                    message,
                    on_event=on_event,
                    cwd=cwd or None,
                    session_id=resume_id,
                    config=config,
                    partner_id=partner_id or None,
                )
                await queue.put(("done", res))
            except Exception as exc:  # pragma: no cover - defensive
                logger.warning("subagent message failed: %s", exc, exc_info=True)
                await queue.put(("fail", str(exc)))

        task = asyncio.create_task(run())
        # The user's own message heads the exchange.
        yield _ndjson({"channel": "user_question", "text": message})
        try:
            while True:
                kind_, item = await queue.get()
                if kind_ == "event":
                    line = {"channel": item.kind, "text": item.text}
                    merge_id = (item.meta or {}).get("merge_id")
                    if merge_id:
                        # Namespace away from the chat turn's consult merge ids.
                        line["merge_id"] = f"side:{merge_id}"
                    yield _ndjson(line)
                elif kind_ == "done":
                    if skey and item.session_id:
                        remember_session(skey, item.session_id, kind=kind, cwd=cwd)
                    yield _ndjson(
                        {"done": True, "success": item.success, "session_id": item.session_id or ""}
                    )
                    break
                else:  # fail
                    yield _ndjson({"channel": "error", "text": item})
                    yield _ndjson({"done": True, "success": False})
                    break
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return StreamingResponse(event_stream(), media_type="application/x-ndjson")


@router.get("/settings")
async def get_settings():
    """Read the consult budget and per-backend run config."""
    return load_subagent_settings().to_dict()


@router.put("/settings", dependencies=[Depends(require_admin)])
async def update_settings(payload: SubagentSettingsPayload):
    """Update the subagent settings (admin-gated; deployment-wide)."""
    merged = load_subagent_settings().to_dict()
    if payload.consult_budget is not None:
        merged["consult_budget"] = payload.consult_budget
    if payload.backends is not None:
        # Merge per backend (and per field) so saving one backend's settings
        # never clobbers the other's or any unsent field.
        backends = dict(merged.get("backends") or {})
        for kind, cfg in payload.backends.items():
            backends[str(kind)] = {**(backends.get(str(kind)) or {}), **(cfg or {})}
        merged["backends"] = backends
    settings = settings_from_dict(merged)
    save_subagent_settings(settings)
    return settings.to_dict()


__all__ = ["router"]
