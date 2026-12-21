"""Run a due cron job for its owner (chat session or partner conversation)."""

from __future__ import annotations

import asyncio
import logging
import sys
from typing import Any
import uuid

from mytutoros.services.cron.service import CronJob

logger = logging.getLogger(__name__)


async def execute_job(job: CronJob) -> tuple[str, str | None]:
    """Returns ``(status, error)`` — status is ok/error/skipped."""
    if job.owner.kind == "partner":
        return await _execute_partner_job(job)
    return await _execute_chat_job(job)


def _reminder_prompt(job: CronJob) -> str:
    return (
        "The scheduled time has arrived. Deliver this reminder to the user now, "
        "as a brief and natural message in their language. Speak directly to them; "
        "do not narrate scheduler status or mention internal job ids.\n\n"
        f"Reminder: {job.message}"
    )


def _notification_text(text: str, *, limit: int = 240) -> str:
    compact = " ".join(str(text or "").split())
    if len(compact) <= limit:
        return compact
    return compact[: limit - 1].rstrip() + "…"


async def _maybe_send_desktop_notification(job: CronJob, text: str) -> None:
    """Best-effort local desktop notification for interactive reminders.

    MyTutorOS still persists/delivers through its normal chat or partner
    channel. This is only a convenience for local macOS runs; failures are
    deliberately non-fatal because launchd/headless servers often cannot
    show notifications.
    """
    if sys.platform != "darwin":
        return
    if not text.strip():
        return
    if job.owner.kind == "partner" and (job.owner.channel or "web") != "web":
        return

    title = f"MyTutorOS: {job.name or 'Reminder'}"
    body = _notification_text(text)
    try:
        proc = await asyncio.create_subprocess_exec(
            "osascript",
            "-e",
            "on run argv",
            "-e",
            "display notification (item 1 of argv) with title (item 2 of argv)",
            "-e",
            "end run",
            body,
            title,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=5)
        if proc.returncode:
            logger.debug("macOS notification failed: %s", stderr.decode(errors="ignore"))
    except Exception:
        logger.debug("macOS notification failed", exc_info=True)


async def _execute_partner_job(job: CronJob) -> tuple[str, str | None]:
    """Run the partner turn and publish the reply through the original channel."""
    from mytutoros.modules.catalog import require_module

    require_module("partners")
    from mytutoros.partners.bus.events import InboundMessage
    from mytutoros.services.partners import get_partner_manager

    instance = get_partner_manager().get_partner(job.owner.partner_id)
    if not instance or not instance.running or not instance.runner:
        return "skipped", "partner not running"

    metadata = dict(job.owner.channel_meta or {})
    metadata["_cron_job_id"] = job.id
    msg = InboundMessage(
        channel=job.owner.channel or "web",
        sender_id="cron",
        chat_id=job.owner.chat_id or "cron",
        content=_reminder_prompt(job),
        metadata=metadata,
        session_key_override=job.owner.session_key or None,
    )
    delivery_meta: dict[str, Any] = dict(job.owner.channel_meta or {})
    try:
        final = await instance.runner.process_message(msg, delivery_meta=delivery_meta)
    except Exception as exc:  # noqa: BLE001
        logger.exception("Partner cron job %s failed", job.id)
        return "error", f"{type(exc).__name__}: {exc}"

    final = final.strip()
    if not final:
        return "error", "turn produced no answer"

    if not delivery_meta.get("_streamed"):
        from mytutoros.partners.bus.events import OutboundMessage
        from mytutoros.partners.bus.queue import MessageBusError

        delivery_meta["_cron_job_id"] = job.id
        try:
            await instance.runner.bus.publish_outbound(
                OutboundMessage(
                    channel=msg.channel,
                    chat_id=msg.chat_id,
                    content=final,
                    metadata=delivery_meta,
                )
            )
        except MessageBusError as exc:
            # The turn produced an answer but the lane refused it: report a
            # failed run instead of claiming an "ok" that never reached the
            # user. The scheduler records the error and moves on.
            logger.warning(
                "Partner cron job %s: outbound bus refused the reply (%s)", job.id, exc.code
            )
            return "error", f"outbound bus refused the reply: {exc.code}"
    await _maybe_send_desktop_notification(job, final)
    return "ok", None


def _live_owner_is_admin(owner) -> bool:
    """Whether a chat cron owner's scope is admin, from the *live* user
    record (audit #71): the stored ``owner.is_admin`` flag is never
    consulted, so a forged or stale persisted flag cannot restore admin
    scope for a regular user. The synthetic local-admin identity (auth-off
    single-user mode) is admin by construction; an unknown user id fails
    closed. Partner owners are never admin here.
    """
    if owner.kind != "chat":
        return False
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID

    if owner.user_id == LOCAL_ADMIN_ID:
        return True
    if not owner.user_id:
        return False
    from mytutoros.multi_user.identity import get_user_by_id

    found = get_user_by_id(owner.user_id)
    if found is None:
        return False
    _username, record = found
    # A disabled account cannot authenticate at all (services/auth.py
    # revocation standard), so disable fails closed here too — stronger
    # than demotion (QA PR #442 B1).
    return not record.get("disabled") and str(record.get("role") or "") == "admin"


async def _execute_chat_job(job: CronJob) -> tuple[str, str | None]:
    """Run one chat turn in the owner's scope and append the exchange to the
    originating session, so the result is waiting in their chat history."""
    from mytutoros.multi_user.models import CurrentUser
    from mytutoros.multi_user.paths import local_admin_user, scope_for_user, user_context
    from mytutoros.services.workspace.context import resolve_workspace_scope, workspace_context
    from mytutoros.services.workspace.models import WorkspaceError

    if _live_owner_is_admin(job.owner):
        user = local_admin_user()
    else:
        user = CurrentUser(
            id=job.owner.user_id,
            username=job.owner.user_id,
            role="user",
            scope=scope_for_user(job.owner.user_id, is_admin=False),
        )

    prompt = _reminder_prompt(job)
    with user_context(user):
        # The session lives in the store of the workspace it was scheduled from.
        try:
            scope = resolve_workspace_scope(job.owner.workspace_id)
        except WorkspaceError:
            return "error", "workspace no longer exists"
        with workspace_context(scope):
            return await _run_chat_turn(job, prompt)


async def _run_chat_turn(job: CronJob, prompt: str) -> tuple[str, str | None]:
    from mytutoros.core.context import UnifiedContext
    from mytutoros.core.stream import StreamEventType
    from mytutoros.runtime.turn_engine import get_turn_engine
    from mytutoros.services.session import get_sqlite_session_store

    store = get_sqlite_session_store()
    session = await store.get_session(job.owner.session_id)
    if session is None:
        return "error", "session no longer exists"

    history = await store.get_messages_for_context(job.owner.session_id)
    context = UnifiedContext(
        session_id=job.owner.session_id,
        user_message=prompt,
        conversation_history=[
            {"role": m.get("role"), "content": m.get("content")}
            for m in history
            if m.get("role") in {"user", "assistant"} and m.get("content")
        ],
        active_capability="chat",
        language=job.owner.language or "en",
        metadata={
            "turn_id": f"cron-{job.id}-{uuid.uuid4().hex[:8]}",
            "source": "cron",
            "cron_job_id": job.id,
        },
    )

    final_text = ""
    errors: list[str] = []
    async for event in get_turn_engine().execute(context):
        meta: dict[str, Any] = event.metadata or {}
        if event.type == StreamEventType.RESULT and event.source == "chat":
            final_text = str(meta.get("response") or "")
        elif event.type == StreamEventType.ERROR and event.content:
            errors.append(event.content)

    if not final_text.strip():
        return "error", (errors[-1] if errors else "turn produced no answer")

    await store.add_message(
        session_id=job.owner.session_id,
        role="user",
        content=prompt,
        capability="chat",
        metadata={"cron_job_id": job.id},
    )
    await store.add_message(
        session_id=job.owner.session_id,
        role="assistant",
        content=final_text,
        capability="chat",
        metadata={"cron_job_id": job.id},
    )
    await _maybe_send_desktop_notification(job, final_text)
    return "ok", None


__all__ = ["execute_job"]
