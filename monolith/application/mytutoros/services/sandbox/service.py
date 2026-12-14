"""
Sandbox service facade.

The single entry point the rest of the app uses. It owns the chosen backend,
caches its liveness probe, enforces per-user quotas, and answers the
capability questions the skill/exec layers ask:

* :func:`exec_capability_available` — does a usable sandbox of this kind
  exist at all? (drives skill ``requires.sandbox`` gating)
* :meth:`SandboxService.isolation_level` — how strong is it? (drives the
  exec policy gate: SYSTEM for everyone, APPLICATION for admins only)
* :meth:`SandboxService.run` — execute, subject to quota.
"""

from __future__ import annotations

import asyncio
import logging

from mytutoros.services.i18n import t
from mytutoros.services.sandbox.backends import (
    BwrapBackend,
    RestrictedSubprocessBackend,
    SandboxBackend,
)
from mytutoros.services.sandbox.config import SandboxSettings, build_backend
from mytutoros.services.sandbox.quota import QuotaExceeded, UserExecQuota
from mytutoros.services.sandbox.spec import ExecRequest, ExecResult, IsolationLevel

logger = logging.getLogger(__name__)

#: Refusal returned when a partner turn reaches host subprocess exec on a
#: multi-user deployment. The turn is a different human from the process
#: identity, and the fallback backend has no filesystem confinement, so a
#: relative path reaches ``data/system/user-secrets``. Kept here (not in i18n)
#: because it names deployment settings an operator must act on.
PARTNER_EXEC_ISOLATION_REQUIRED = (
    "Partner code execution requires OS-level isolation on a multi-user "
    "deployment. Configure a sandbox runner (MYTUTOROS_SANDBOX_RUNNER_URL) or "
    "use bwrap, or set MYTUTOROS_SANDBOX_ALLOW_SUBPROCESS=false to turn host "
    "subprocess exec off."
)


def _partner_turn_active() -> bool:
    """Whether the current turn is a partner turn.

    The partner turn contextvar is set for the whole turn, including turns that
    run under the human owner's identity because a content workspace is bound.
    Checking the current user id alone would miss that shape.
    """
    from mytutoros.services.partners.interaction import get_partner_turn_context

    return get_partner_turn_context() is not None


class SandboxService:
    def __init__(self, settings: SandboxSettings | None = None) -> None:
        self._settings = settings or SandboxSettings.from_env()
        self._backend: SandboxBackend | None = build_backend(self._settings)
        self._healthy: bool | None = None
        self._health_detail = ""
        self._health_lock = asyncio.Lock()
        self._quota = UserExecQuota(
            max_concurrent=self._settings.max_concurrent_per_user,
            max_per_minute=self._settings.max_runs_per_minute_per_user,
        )

    @property
    def settings(self) -> SandboxSettings:
        return self._settings

    async def _ensure_healthy(self) -> bool:
        if self._backend is None:
            return False
        if self._healthy is not None:
            return self._healthy
        async with self._health_lock:
            if self._healthy is None:
                try:
                    self._healthy, self._health_detail = await self._backend.health()
                except Exception as exc:
                    self._healthy = False
                    self._health_detail = f"health check failed: {exc}"
                if not self._healthy:
                    logger.warning(
                        "sandbox backend %s unhealthy: %s",
                        type(self._backend).__name__,
                        self._health_detail,
                    )
                    await self._try_subprocess_fallback()
        return bool(self._healthy)

    async def _try_subprocess_fallback(self) -> None:
        """Fall back to restricted subprocess when bwrap cannot run.

        Honours ``sandbox_allow_subprocess``. A down runner sidecar is left
        failed — the main process must not start executing untrusted shell.
        """
        if not self._settings.allow_subprocess:
            return
        if not isinstance(self._backend, BwrapBackend):
            return
        fallback = RestrictedSubprocessBackend()
        try:
            healthy, detail = await fallback.health()
        except Exception as exc:
            logger.warning("subprocess fallback health check failed: %s", exc)
            return
        if not healthy:
            logger.warning("subprocess fallback unhealthy: %s", detail)
            return
        logger.info(
            "sandbox backend %s failed (%s); falling back to %s",
            type(self._backend).__name__,
            self._health_detail,
            type(fallback).__name__,
        )
        self._backend = fallback
        self._healthy = True
        self._health_detail = "fallback subprocess functional"

    async def isolation_level(self) -> IsolationLevel:
        """Effective isolation level (OFF when no healthy backend)."""
        if not await self._ensure_healthy() or self._backend is None:
            return IsolationLevel.OFF
        return self._backend.level

    async def available(self) -> bool:
        return await self.isolation_level() is not IsolationLevel.OFF

    async def run(self, request: ExecRequest, *, user_id: str) -> ExecResult:
        """Run *request* for *user_id*, enforcing quota; never raises for
        command failure — only the sandbox/quota envelope is reported via
        :attr:`ExecResult.error`."""
        if not await self._ensure_healthy() or self._backend is None:
            return ExecResult(error=self._health_detail or t("sandbox.no_backend"))
        # Backstop for partner turns: the loop hides exec and
        # ``exec_capability_available`` hides it from the capability pipelines,
        # but every path that reaches the sandbox still answers here. An
        # unhealthy bwrap backend degrades to the APPLICATION fallback in
        # ``_try_subprocess_fallback`` above, so this refusal covers that
        # case; a down runner stays failed at OFF and is refused on health
        # above, before any backend runs.
        if await self.isolation_level() is IsolationLevel.APPLICATION:
            from mytutoros.multi_user.context import auth_enabled

            if auth_enabled() and _partner_turn_active():
                return ExecResult(error=PARTNER_EXEC_ISOLATION_REQUIRED)
        # Backstop for the per-user exec grant: pipelines hide the exec tool
        # when the grant denies it, but any path that reaches the sandbox
        # directly still answers to the same policy.
        try:
            from mytutoros.multi_user.tool_access import exec_override

            if exec_override() is False:
                return ExecResult(error=t("sandbox.disabled_for_account"))
        except Exception:
            logger.warning("per-user exec policy check failed; continuing", exc_info=True)
        try:
            lease = await self._quota.acquire(user_id)
        except QuotaExceeded as exc:
            return ExecResult(error=str(exc))
        async with lease:
            return await self._backend.exec(request)


_service: SandboxService | None = None


def get_sandbox_service() -> SandboxService:
    global _service
    if _service is None:
        _service = SandboxService()
    return _service


def reset_sandbox_service() -> None:
    """Drop the cached service (tests / config reloads)."""
    global _service
    _service = None


def exec_capability_available(kind: str = "shell") -> bool:
    """Whether a usable sandbox exists - used by skill ``requires.sandbox``.

    Synchronous (skill summary rendering is sync). Returns ``True`` when a
    backend is configured at all; the per-run health probe still gates
    actual execution, so a configured-but-down runner won't silently run
    unsandboxed. A partner turn on a multi-user deployment is answered
    ``False`` at APPLICATION isolation: the capability pipelines mount exec
    from this answer, and the run backstop would refuse it anyway - hiding it
    here avoids offering a tool the turn cannot use (audit #58 follow-up).
    """
    if kind not in ("", "shell"):
        return False
    service = get_sandbox_service()
    if service._backend is None:
        return False
    if getattr(service._backend, "level", None) is IsolationLevel.APPLICATION:
        from mytutoros.multi_user.context import auth_enabled

        if auth_enabled() and _partner_turn_active():
            return False
    return True


__all__ = [
    "SandboxService",
    "exec_capability_available",
    "get_sandbox_service",
    "reset_sandbox_service",
]
