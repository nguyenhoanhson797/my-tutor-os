"""The daily memory consolidation job.

``load`` re-authorizes and reads the learner's evidence and memory in one transaction. ``run``
makes one bounded model call with no database session. ``write`` stores the result in a new
transaction after it authorizes again and reads the personalization switch again, because
either can change while the model works.

The ledger row for the day is the job's own budget counter. The job never reads or writes the
chat daily cap.
"""

import asyncio
from dataclasses import dataclass
from datetime import date, datetime
import logging

from sqlalchemy import select

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.dispatcher import PhasedJobHandler
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.memory import consolidation
from mytutoros.platform.memory.consolidation import JOB_KIND, SUBJECT_KIND
from mytutoros.platform.memory.models import MemoryConsolidation
from mytutoros.platform.memory.service import personalization_enabled, personalization_on
from mytutoros.platform.permissions import authorize

logger = logging.getLogger(__name__)

# Under the 60-second job lease, so the run needs no heartbeat.
CALL_TIMEOUT_SECONDS = 45
__all__ = ["JOB_KIND", "ConsolidationHandler", "consolidation_handler", "resolve_memory_subject"]


def resolve_memory_subject(session, actor, subject_id):
    """A learner's own memory is the only memory subject. Nobody else may run it."""
    if subject_id != actor.user_id:
        raise PlatformError("not_found")
    return ResolvedResource(
        ResourceRef(SUBJECT_KIND, actor.user_id, actor.tenant_id, actor.user_id),
        frozenset({"agent.run"}),
    )


@dataclass(frozen=True)
class Loaded:
    day: date
    # Why the run does nothing, or None when it should call the model.
    skip: str | None
    system: str = ""
    prompt: str = ""
    evidence: dict | None = None
    through: datetime | None = None
    # The member layer resolved for this learner, when the gateway resolves turns. The model
    # call is billed to that layer, never to the deployment key (item 216).
    resolved: object = None


@dataclass(frozen=True)
class Outcome:
    skip: str | None = None
    failure: str | None = None
    text: str = ""
    usage: dict | None = None
    evidence: dict | None = None
    through: datetime | None = None


class ConsolidationHandler(PhasedJobHandler):
    def __init__(self, gateway, deletion_ledger):
        self.gateway = gateway
        self.deletion_ledger = deletion_ledger

    def _ledger(self, session, actor, day, *, lock=False):
        statement = select(MemoryConsolidation).where(
            MemoryConsolidation.tenant_id == actor.tenant_id,
            MemoryConsolidation.user_id == actor.user_id,
            MemoryConsolidation.day == day,
        )
        if lock:
            statement = statement.with_for_update()
        return session.scalar(statement)

    def load(self, session, lease):
        if self.deletion_ledger is None:
            raise RuntimeError("Consolidation worker requires external deletion authority")
        self.deletion_ledger.require_ready()
        actor = lease.actor
        authorize(session, actor, "agent.run", lease.resource)
        day = date.fromisoformat(lease.payload["day"])
        row = self._ledger(session, actor, day)
        if row is None or row.state != "queued":
            # The run already ended, or was ended by the learner. Nothing is left to do.
            return Loaded(day, "handled")
        if not self.gateway.policy.enabled:
            return Loaded(day, "agent_disabled")
        resolves_turns = bool(getattr(self.gateway, "resolved_turns_enabled", False))
        if not resolves_turns and getattr(self.gateway, "completion", None) is None:
            return Loaded(day, "no_model")
        if not personalization_on(session, actor):
            return Loaded(day, "personalization_off")
        resolved = None
        if resolves_turns:
            # The layer that wins is the layer charged: resolve the learner's own layer the
            # same way a turn does, and let a refusal skip the job by its named reason instead
            # of billing the deployment key behind the member's back (switched-off profile,
            # no layer, or a platform key the deployment does not allow for this member).
            from .turn_credentials import resolve_turn

            try:
                resolved = resolve_turn(session, actor, None)
            except PlatformError as error:
                reason = (getattr(error, "details", {}) or {}).get("reason") or "not_configured"
                return Loaded(day, reason)
        evidence = consolidation.collect_evidence(
            session, actor, consolidation.evidence_floor(session, actor.tenant_id, actor.user_id)
        )
        through = consolidation.evidence_through(evidence)
        if through is None:
            return Loaded(day, "no_evidence")
        system, prompt = consolidation.build_prompt(
            evidence,
            consolidation.facts_for_prompt(session, actor),
            consolidation.notes_for_prompt(session, actor),
            today=day,
        )
        return Loaded(day, None, system, prompt, evidence, through, resolved)

    def run(self, loaded, lease):
        if loaded.skip is not None:
            return Outcome(skip=loaded.skip)
        usage = {"input_chars": len(loaded.prompt) + len(loaded.system)}
        complete = self.gateway.completion
        if loaded.resolved is not None:
            from .gateway import provider_settings_for
            from .provider import make_completion

            complete = make_completion(
                provider_settings_for(loaded.resolved),
                member=loaded.resolved.billing == "byok",
            )
        try:
            text = asyncio.run(
                asyncio.wait_for(complete(loaded.prompt, loaded.system), CALL_TIMEOUT_SECONDS)
            )
        except asyncio.TimeoutError:
            return Outcome(failure="timeout", usage=usage)
        except Exception as error:
            # The class name only: a provider error can echo the request.
            logger.warning("Memory consolidation call failed: %s", type(error).__name__)
            return Outcome(failure="model_error", usage=usage)
        usage["output_chars"] = len(text) if isinstance(text, str) else 0
        return Outcome(
            text=text if isinstance(text, str) else "",
            usage=usage,
            evidence=loaded.evidence,
            through=loaded.through,
        )

    def write(self, session, lease, outcome):
        actor = lease.actor
        # The job row first, as every writer of job-owned rows does, so an account deletion
        # and this write cannot each wait on the other.
        session.execute(select(Job.id).where(Job.id == lease.job_id).with_for_update())
        authorize(session, actor, "agent.run", lease.resource)
        day = date.fromisoformat(lease.payload["day"])
        row = self._ledger(session, actor, day, lock=True)
        if row is None or row.state != "queued":
            return {"state": row.state if row else "missing"}
        if outcome.skip is not None:
            return self._close(session, row, "skipped", outcome.skip, outcome.usage)
        if outcome.failure is not None:
            return self._close(session, row, "failed", outcome.failure, outcome.usage)
        # Taking the switch under its lock keeps a learner who turns it off from racing this
        # write: the toggle waits for this transaction, or this read sees it off.
        if not personalization_enabled(session, actor):
            return self._close(session, row, "skipped", "personalization_off", outcome.usage)
        try:
            result = consolidation.parse_result(outcome.text)
        except ValueError:
            return self._close(session, row, "failed", "invalid_response", outcome.usage)
        audit = consolidation.audit_and_dedupe(session, actor)
        counts = consolidation.apply_result(session, actor, result, outcome.evidence)
        row.evidence_through = outcome.through
        return self._close(session, row, "done", None, {**outcome.usage, **audit, **counts})

    @staticmethod
    def _close(session, row, state, reason, usage):
        row.state = state
        row.reason = reason
        row.usage = usage or {}
        session.flush()
        return {"state": state}


def consolidation_handler(gateway, deletion_ledger=None):
    return ConsolidationHandler(gateway, deletion_ledger)
