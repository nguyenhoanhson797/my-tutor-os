import asyncio
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import timedelta
import logging
import time
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from sqlalchemy import func, or_, select, text

from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.database import session_scope
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User, utcnow
from mytutoros.platform.identity.service import actor_for_user, actor_resolution_cache
from mytutoros.platform.jobs.dispatcher import REVOKED_CODES, AuthorizationRevoked, PhasedJobHandler
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import cancel_job, enqueue_job, get_job, heartbeat_job
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.organizations.models import Group, GroupMember, LinkRedemption
from mytutoros.platform.permissions import authorize
from mytutoros.platform.sharing.models import CourseGrant

from . import content_style, learner_profile, spend_limits
from .adapters import AgentContextAdapter
from .call_guard import JobScope, tag
from .conversations import HOME_KIND, LESSON_KIND, bind_lesson_thread, ensure_conversation
from .memory_recorder import MemoryRecorder, store_remembered
from .models import AgentBinding, AgentPolicySettings, AgentTask, ProviderProfile
from .modes import mode_for_task_type
from .narration import DeltaGuard
from .policy import TOOL_TASK_TYPES, WRITE_TASK_TYPES, TaskInputs, validate_output
from .provider import PROBE_KEY_REJECTED
from .quiz_turns import MAX_QUIZ_RESULTS, QUIZ_KEY, RESULTS_KEY, stored_quiz, stored_quiz_result
from .tracing import build_tracer
from .turn_credentials import BYOK_SOURCES, key_source, resolve_turn

logger = logging.getLogger(__name__)

JOB_KIND = "agent.execute.v1"
_GATE_ATTEMPTS = 3

# Deterministic failures would fail the same way on a retry; only transient provider
# or wall-clock failures keep the dispatcher's retry policy. The own-account CLI
# codes join them: a refused backend is a settings/terms answer and a failed CLI
# run ends the turn (design 83), never a retry storm.
_NO_RETRY_CODES = frozenset(
    {
        "budget_exhausted",
        "validation_error",
        "not_found",
        "forbidden",
        "no_final_answer",
        "op_invalid",
        "conflict",
        "rate_limited",
        "backend_refused",
        "cli_backend_failed",
        PROBE_KEY_REJECTED,
    }
)


def _merge_usage(prior, current):
    """Add the usage of an earlier failed attempt to the final one, field by field."""
    if not prior:
        return current
    if not current:
        return prior
    merged = dict(current)
    for key, value in prior.items():
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            existing = merged.get(key)
            if isinstance(existing, (int, float)) and not isinstance(existing, bool):
                merged[key] = existing + value
            elif key not in merged or existing is None:
                # A counter only the earlier attempt reported (for example cache_read_tokens
                # when the final attempt's provider sent no cache figures) is still spend and
                # must not vanish from the merged row.
                merged[key] = value
    return merged


def _gate_ids(session, actor, row):
    """Ids of every row the write-time authorization reads, read without locks."""
    if row.task_type == "tutor":
        # A column select, not session.get: an identity-map object would hide a release
        # change committed by another transaction, and the write would skip its owner lock.
        enrollment = session.execute(
            select(Enrollment.id, Enrollment.release_id, Enrollment.course_id).where(
                Enrollment.id == UUID(str(row.inputs["enrollment_id"]))
            )
        ).one_or_none()
        enrollments = [enrollment.id] if enrollment else []
        releases = [enrollment.release_id] if enrollment else []
        courses = [enrollment.course_id] if enrollment else []
    else:
        enrollment = None
        if row.inputs.get("course_id"):
            courses = [UUID(str(row.inputs["course_id"]))]
        elif row.inputs.get("enrollment_id"):
            enrollment = session.execute(
                select(Enrollment.id, Enrollment.release_id, Enrollment.course_id).where(
                    Enrollment.id == UUID(str(row.inputs["enrollment_id"])),
                    Enrollment.learner_id == actor.user_id,
                    Enrollment.tenant_id == actor.tenant_id,
                )
            ).one_or_none()
            courses = [enrollment.course_id] if enrollment else []
        else:
            courses = []
        enrollments = [enrollment.id] if enrollment else []
        releases = [enrollment.release_id] if enrollment else []
    grants = []
    if courses:
        # Every grant, revoked or not: a revoke committed later must still wait on our lock.
        grants = session.execute(
            select(CourseGrant.id, CourseGrant.scope, CourseGrant.target_id).where(
                CourseGrant.course_id.in_(courses)
            )
        ).all()
    groups = sorted({target for _, scope, target in grants if scope == "group"})
    orgs = {target for _, scope, target in grants if scope == "organization"}
    grant_ids = sorted(grant_id for grant_id, _, _ in grants)
    group_members, redemptions, memberships = [], [], []
    if groups:
        group_members = session.scalars(
            select(GroupMember.id).where(
                GroupMember.user_id == actor.user_id, GroupMember.group_id.in_(groups)
            )
        ).all()
        orgs |= set(session.scalars(select(Group.tenant_id).where(Group.id.in_(groups))).all())
    if grant_ids:
        redemptions = session.scalars(
            select(LinkRedemption.id).where(
                LinkRedemption.grant_id.in_(grant_ids), LinkRedemption.user_id == actor.user_id
            )
        ).all()
    memberships = session.scalars(
        select(Membership.id).where(
            Membership.user_id == actor.user_id,
            Membership.tenant_id.in_(sorted({actor.tenant_id, *orgs})),
        )
    ).all()
    # The release guard reads its owner's user row (deletion status, ledger) and the
    # catalog policy reads listings that name the release. Both must be locked too.
    owners = []
    listings = []
    if releases:
        owners = session.scalars(
            select(CourseRelease.owner_id).where(CourseRelease.id.in_(releases))
        ).all()
        listings = session.scalars(
            select(CatalogListing.id).where(CatalogListing.release_id.in_(releases))
        ).all()
    return {
        "groups": sorted(groups),
        "group_members": sorted(group_members),
        "redemptions": sorted(redemptions),
        "enrollments": sorted(enrollments),
        "grants": grant_ids,
        "user": sorted({actor.user_id, *owners}),
        "memberships": sorted(memberships),
        "releases": sorted(releases),
        "courses": sorted(courses),
        "listings": sorted(listings),
    }


def _share(session, model, ids):
    if ids:
        session.execute(
            select(model.id).where(model.id.in_(ids)).order_by(model.id).with_for_update(read=True)
        )


# Global lock order for the write path, shared with account deletion
# (operations/service.py, reconcile_subject). Job and AgentTask come first, taken in
# _lock_for_write; the gate tables follow in this order. A new gate table must be added
# here at its place in the order.
GATE_LOCK_ORDER = (
    "platform_organization_groups",
    "platform_organization_group_members",
    "platform_share_link_redemptions",
    "platform_learning_enrollments",
    "platform_course_grants",
    "platform_users",
    "platform_memberships",
    "platform_course_releases",
    "platform_courses",
    "platform_catalog_listings",
)
# Each gate table's model and the key it has in _gate_ids. _lock_write_gates walks
# GATE_LOCK_ORDER, so production and the constant share one order.
_GATE_TABLES = {
    "platform_organization_groups": (Group, "groups"),
    "platform_organization_group_members": (GroupMember, "group_members"),
    "platform_share_link_redemptions": (LinkRedemption, "redemptions"),
    "platform_learning_enrollments": (Enrollment, "enrollments"),
    "platform_course_grants": (CourseGrant, "grants"),
    "platform_users": (User, "user"),
    "platform_memberships": (Membership, "memberships"),
    "platform_course_releases": (CourseRelease, "releases"),
    "platform_courses": (CourseDraft, "courses"),
    "platform_catalog_listings": (CatalogListing, "listings"),
}


class _GateChanged(Exception):
    """The gate set moved while it was being locked; the savepoint is rolled back."""


def _lock_write_gates(session, lease, row):
    # Deletion's own order is the same: jobs, agent tasks, group members, redemptions,
    # enrollments, grants, user, membership, releases (read, disposition insert),
    # drafts (update), listings (update). Locks are FOR SHARE, so a revoke committed
    # before this point is seen, and one committed after waits for this write.
    # Tenant takes no lock: no product path changes Tenant.kind after insert.
    # InstructionDisposition takes no lock: it is read after the owner's User row lock,
    # and deletion inserts it while holding that lock.
    gates = _gate_ids(session, lease.actor, row)
    for table in GATE_LOCK_ORDER:
        model, key = _GATE_TABLES[table]
        _share(session, model, gates[key])
    return gates


def _lock_for_write(session, lease):
    session.execute(select(Job.id).where(Job.id == lease.job_id).with_for_update())
    row = session.scalar(
        select(AgentTask).where(AgentTask.id == lease.resource.id).with_for_update()
    )
    if row is None:
        # A missing task is an integrity error, raised by the task check that follows.
        return
    for _ in range(_GATE_ATTEMPTS):
        try:
            # The gate locks live in a savepoint. If the set moved, rolling back drops
            # them, so the retry never waits on a gate while holding a later one.
            with session.begin_nested():
                gates = _lock_write_gates(session, lease, row)
                # Re-read the gates now that they are locked; a grant committed in
                # between changes the set, and the write retries with the new one.
                if _gate_ids(session, lease.actor, row) != gates:
                    raise _GateChanged
            return
        except _GateChanged:
            continue
    raise PlatformError("conflict", "Authorization changed while the write was locking")


def owned(session, actor, task_id, *, check_access=True):
    """The caller's own task row, after a fresh membership and ownership check.

    Read paths (get/cancel/view, events, stream, job resolution) do not need the task's
    built context, so they use the lightweight access check (``check_access=True``): fresh
    actor resolution, task tenant/user ownership, and the task type's input and resource
    authorization. The worker's load path calls its own full ``Adapter.build`` before a run;
    it passes ``check_access=False`` here only to skip a duplicate access pass.
    """
    with actor_resolution_cache(session):
        actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
        row = session.info.get("agent_pending", {}).get(task_id) or session.get(AgentTask, task_id)
        if not row or row.tenant_id != actor.tenant_id or row.user_id != actor.user_id:
            raise PlatformError("not_found")
        if check_access:
            AgentContextAdapter().check_access(session, actor, row.task_type, row.inputs)
        return row


def resolve_task(session, actor, task_id):
    row = owned(session, actor, task_id)
    return ResolvedResource(
        ResourceRef("agent_task", row.id, row.tenant_id, row.user_id),
        frozenset({"agent.run", "job.read", "job.cancel"}),
    )


DAY_SECONDS = 86400


IN_FLIGHT_STATES = ("queued", "running")


def _spend(rows, policy):
    """Sum settled cost and reserved-or-settled tokens over usage rows.

    An in-flight task has no usage yet, so it reserves the per-task token cap; cost is only
    known once a turn settles, and reserving the per-task cost ceiling for every queued task
    would refuse a start that has spent nothing. The overshoot bound is therefore the number of
    concurrently in-flight turns times ``policy.max_cost_usd``.

    A BYOK row (``billing = "byok"``) was paid by the member's or workspace's own key, so it
    counts toward none of the platform caps, tokens included. (A BYOK task still in flight has
    no usage to tell it apart yet and reserves tokens until it settles.)
    """
    cost = 0.0
    tokens = 0
    for usage, state in rows:
        if usage is None and state in IN_FLIGHT_STATES:
            tokens += policy.max_total_tokens
        elif str((usage or {}).get("billing") or "").lower() != "byok":
            cost += float((usage or {}).get("total_cost_usd") or 0)
            tokens += int((usage or {}).get("total_tokens") or 0)
    return cost, tokens


#: A task that failed on the provider before it produced an answer cost the platform nothing and
#: gave the member nothing, so it is not a used-up slot of the daily task count.
NOT_COUNTED_FAILURES = ("provider_unavailable", "provider_rejected_request")


def _enforce_daily_task_count(session, actor, limit):
    """Refuse a start when the user's counted tasks in the last 24 hours reach ``limit``.

    Counted: every task on the platform key except the ones that failed with a provider error
    before answering. BYOK tasks are not counted; a run on the user's own key never reaches here,
    but a key the user used earlier in the window must not eat today's platform slots.

    ``limit`` is the resolved allowance (``run_limits.daily_task_limit``), not a fixed number.
    The refusal names the limit and when the oldest counted task leaves the window.
    """
    billing = AgentTask.usage["billing"].astext
    count, oldest = session.execute(
        select(func.count(), func.min(AgentTask.created_at))
        .select_from(AgentTask)
        .outerjoin(Job, Job.id == AgentTask.job_id)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.created_at >= utcnow() - timedelta(seconds=DAY_SECONDS),
            func.coalesce(billing, "") != "byok",
            or_(
                Job.state.is_(None),
                Job.state != "failed",
                func.coalesce(Job.error_code, "").not_in(NOT_COUNTED_FAILURES),
            ),
        )
    ).one()
    if count < limit:
        return
    reset = (
        int(
            max(
                (oldest + timedelta(seconds=DAY_SECONDS) - utcnow()).total_seconds(),
                1,
            )
        )
        if oldest is not None
        else DAY_SECONDS
    )
    raise PlatformError(
        "rate_limited",
        f"You have reached today's tutor limit ({limit} messages); it resets in "
        f"{max(1, -(-reset // 3600))} h.",
        details={"scope": "daily_tasks", "limit": limit, "retry_after_seconds": reset},
    )


def _enforce_spend_caps(session, actor, spend_rows, limits, *, byok):
    """Hold the start to the layered spend caps (see ``spend_limits``).

    The resolved minimum covers the member's own caps, the workspace's member default, the
    workspace row and the operator ceiling; the workspace aggregate is checked against the
    workspace row's own values in the same pass. A BYOK turn skips the USD checks (it spends
    no platform money) but still counts its tokens.
    """
    effective = spend_limits.resolve(spend_rows)
    spend_limits.enforce_turn_caps(
        session,
        actor,
        spend_rows,
        effective,
        max_total_tokens=int(limits.max_total_tokens),
        byok=byok,
    )
    if not byok:
        # PR B (item 29): the monthly credit total and the start RPM bound the platform
        # key only; a BYOK turn is charged nothing and counted nowhere.
        spend_limits.enforce_credits_rpm(
            session,
            actor,
            spend_rows,
            max_total_tokens=int(limits.max_total_tokens),
        )


def _month_window_start(now):
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _next_month_start(now):
    start = _month_window_start(now)
    if start.month == 12:
        return start.replace(year=start.year + 1, month=1)
    return start.replace(month=start.month + 1)


def _enforce_global_caps(session, policy):
    """Refuse a start when every tenant's spend reaches a product-wide ceiling.

    Two windows, both summed over all tenants so one account cannot spend the budget the
    ceilings protect: a rolling 24 hours and the current UTC calendar month. The per-member
    caps (``spend_limits``) run first and stay in force. Cost counts when a turn settles; an
    in-flight task reserves tokens only, so the overshoot bound is the number of concurrent
    turns times ``policy.max_cost_usd``. Callers hold the global advisory lock taken in
    start_task, so concurrent starts cannot all pass a check that only one of them should. A
    refused start creates no task row and no job.

    The ceiling is the operator's environment value minuted with a saved global row (the
    platform admin's ceiling, finally applied here): whichever is smaller wins.
    """
    settings = PlatformSettings()
    global_row = session.scalar(
        select(AgentPolicySettings).where(AgentPolicySettings.scope == "global")
    )
    saved_daily = float(global_row.daily_usd) if global_row and global_row.daily_usd else 0.0
    saved_monthly = float(global_row.monthly_usd) if global_row and global_row.monthly_usd else 0.0
    daily_ceiling = (
        min(settings.agent_global_daily_usd, saved_daily)
        if saved_daily > 0
        else settings.agent_global_daily_usd
    )
    monthly_ceiling = (
        min(settings.agent_global_monthly_usd, saved_monthly)
        if saved_monthly > 0
        else settings.agent_global_monthly_usd
    )
    now = utcnow()
    month_start = _month_window_start(now)
    daily_cutoff = now - timedelta(seconds=DAY_SECONDS)
    rows = session.execute(
        select(AgentTask.usage, AgentTask.created_at, Job.state)
        .outerjoin(Job, Job.id == AgentTask.job_id)
        .where(AgentTask.created_at >= month_start)
    ).all()
    # One query, two windows: the month covers the day, so the daily window is a filter here.
    daily, _ = _spend(
        [(usage, state) for usage, created_at, state in rows if created_at >= daily_cutoff],
        policy,
    )
    if daily >= daily_ceiling:
        raise PlatformError(
            "rate_limited",
            "Service assistance limit reached",
            details={
                "scope": "global_daily",
                "layer": "ceiling",
                "retry_after_seconds": DAY_SECONDS,
            },
        )
    monthly, _ = _spend([(usage, state) for usage, _, state in rows], policy)
    if monthly >= monthly_ceiling:
        retry = int((_next_month_start(now) - now).total_seconds())
        raise PlatformError(
            "rate_limited",
            "Service assistance limit reached",
            details={
                "scope": "global_monthly",
                "layer": "ceiling",
                "retry_after_seconds": max(retry, 1),
            },
        )


def view(session, actor, row):
    job = get_job(session, actor, row.job_id)
    result = {
        "id": str(row.id),
        "job_id": str(row.job_id),
        "task_type": row.task_type,
        "state": job.state,
        "attempt_count": job.attempt_count,
        "error_code": job.error_code,
        "output": row.output if job.state == "succeeded" else None,
        "usage": row.usage if job.state == "succeeded" else None,
        "review_required": row.task_type != "tutor",
        "created_at": row.created_at.isoformat(),
    }
    conversation_id = row.conversation_id or row.inputs.get("conversation_id")
    if conversation_id:
        result["conversation_id"] = str(conversation_id)
    return result


def _pays_with_own_key(session, actor, gateway, conversation_model=None):
    """Whether this actor's run will be charged to their own or their workspace's key.

    Read without decrypting. A test gateway that does not resolve per-run credentials always
    runs on the platform key. A conversation pin counts only where the run resolves its own
    credential, as the run does.
    """
    if not getattr(gateway, "supports_resolved_turn", False):
        return False
    from .turn_credentials import BYOK_SOURCES, key_source

    pin = conversation_model if getattr(gateway, "resolved_turns_enabled", False) else None
    return key_source(session, actor, pin) in BYOK_SOURCES


def _cli_choice_carries_start(session, actor, gateway):
    """Whether a selectable saved CLI choice carries this start, so no platform price applies.

    A subscription turn is paid by the tool's own account, not the platform key: it records zero
    platform cost (see ``_run_cli_backend_task``), so a USD cap has no bill to enforce there, the
    same way a BYOK run is exempt. Only a choice the selection rule accepts counts. A refused
    choice returns False, so the start falls through to the price gate and the turn refuses closed
    rather than running on a provider.
    """
    if session is None or not hasattr(gateway, "_cli_status"):
        return False
    saved = gateway._saved_cli_choice(session, actor)
    if saved is None:
        return False
    return gateway._cli_status(saved)["available"] is True


def _price_gate(session, actor, gateway, byok):
    """Refuse a start a USD cap cannot price; the one decision both start and its test use.

    A USD cap that cannot see a price would be a false guarantee, so refuse before the lock and
    before any row. Uncapped deployments may still run on the documented fallback estimate. A BYOK
    run and a selectable own-account CLI choice are exempt: neither is billed to the platform.
    """
    if byok or _cli_choice_carries_start(session, actor, gateway):
        return
    from mytutoros.platform.agent.gateway import require_price_when_capped

    require_price_when_capped()


#: The grouping keys the activity history filters by (item 79), copied from a run's
#: inputs onto its task row at start. Only ids the client already sent; nothing derived.
SCOPE_KEYS = ("course_id", "lesson_id", "block_id", "enrollment_id")


def scope_from_inputs(inputs: dict) -> dict:
    return {key: str(inputs[key]) for key in SCOPE_KEYS if inputs.get(key) not in (None, "")}


def _seed_default_binding(session, actor):
    """Seed one ``default`` binding from the saved tutor profile, lazily and once.

    The desktop writes no AgentBinding, so a saved provider-profile choice would otherwise
    fail the flag-on start closed. Any existing binding is an explicit choice and is never
    overwritten. A choice that cannot be bound leaves no row and the existing refusal still
    applies. The write rides the request transaction (one savepoint), so a refused start
    leaves nothing behind.
    """
    from . import provider_profiles, run_models, settings_service

    existing = session.scalar(
        select(AgentBinding.id)
        .where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
        )
        .limit(1)
    )
    if existing is not None:
        return
    choice = settings_service.saved_profile_choice(session, actor)
    if choice is None:
        return
    try:
        profile_id = UUID(str(choice["profile_id"]))
    except (ValueError, TypeError):
        return
    profile = session.scalar(
        select(ProviderProfile).where(
            ProviderProfile.id == profile_id,
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None or not profile.enabled:
        return
    model = choice["model"] or provider_profiles.first_model_id(session, profile.id)
    try:
        with session.begin_nested():
            run_models.save_binding(session, actor, "default", provider_id=profile.id, model=model)
    except PlatformError:
        return


def _agent_settings_start_resolution(session, actor, gateway, task_type, inputs):
    """The flag-on run-start resolution (item 77 slice C), or ``None`` with the flag off.

    Read-only against the owner's profiles and keys: no task row, no job and no spend yet. A
    start mode that cannot resolve raises ``provider_unavailable`` with its named reason here,
    before anything is created; broken non-start modes and broken sub bindings are recorded on
    the result instead of refusing the run. A saved own-account CLI choice carries its start
    on its own subscription, so it is not resolved through the platform profiles.
    """
    from .deepagents_runner import agent_settings_enabled, resolve_run_catalog
    from .policy import TOOL_TASK_TYPES

    if not agent_settings_enabled():
        return None
    if task_type not in TOOL_TASK_TYPES:
        return None
    if _cli_choice_carries_start(session, actor, gateway):
        return None
    _seed_default_binding(session, actor)
    return resolve_run_catalog(session, actor, task_type=task_type, inputs=inputs)


def start_task(session, actor, task_type, inputs, idempotency_key, gateway):
    inputs = TaskInputs.model_validate(inputs).model_dump(mode="json")
    if task_type == "learner_chat":
        # Bound before the digest, so a replay digests the same inputs as the first call.
        inputs = bind_lesson_thread(actor, inputs)
    if task_type == "builder_chat" and not inputs.get("conversation_id"):
        # Every builder turn belongs to exactly one conversation, even the first.
        # Deriving it from the idempotency key keeps a retry on the same conversation
        # instead of changing the request digest.
        inputs["conversation_id"] = str(
            uuid5(
                NAMESPACE_URL,
                f"agent-conversation:{actor.tenant_id}:{actor.user_id}:{idempotency_key}",
            )
        )
    # Flag ON: the start mode resolves here, before any spend or row. The worker resolves
    # again for the run itself because a setting can change while the task waits in the queue.
    start_resolution = _agent_settings_start_resolution(session, actor, gateway, task_type, inputs)
    if start_resolution is not None:
        # The owner's own profile and key pay for a flag-on run: no platform USD cap applies.
        byok = True
    else:
        byok = _pays_with_own_key(session, actor, gateway, inputs.get("conversation_model"))
    # One resolution for the start path: the input caps the caller is held to, the context budget
    # the adapter fits into, and the daily allowance checked below. The worker resolves again for
    # the run itself, because a setting can change while the task waits in the queue.
    from . import run_limits

    policy_rows = run_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    limits = run_limits.resolve(
        session,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        task_type=task_type,
        byok=byok,
        rows=policy_rows,
    )
    # The pydantic model carries the rail; this is the resolved, smaller limit.
    for name, field in (("prompt", "prompt_max_chars"), ("message", "message_max_chars")):
        value = inputs.get(name)
        if value is not None and len(str(value)) > int(getattr(limits, field)):
            raise PlatformError(
                "validation_error",
                f"{name.capitalize()} is longer than this workspace allows",
                details={"fields": {name: "too_long"}, "limit": int(getattr(limits, field))},
            )
    # Validation only: authorize the inputs and resources now, then the worker's load builds
    # the context fresh, so a setting or course change while queued is honored.
    AgentContextAdapter().check_access(session, actor, task_type, inputs, limits=limits)
    # Which layer pays decides whether the platform probe is needed; a BYOK member must be able
    # to start while the platform key is absent or unhealthy. Test gateways keep the old gate.
    startable = getattr(gateway, "require_startable", None)
    if start_resolution is not None:
        # The flag-on resolution above is this start's gate: an owned, enabled provider with a
        # listed model and a key that opened. The agent-enabled policy still applies.
        policy = getattr(gateway, "policy", None)
        if policy is not None:
            policy.require_available()
    elif startable is not None:
        startable(actor, session, inputs.get("conversation_model"))
    else:
        gateway.require_available()
    # A USD cap that cannot see a price would be a false guarantee, so refuse before the lock and
    # before any row. Uncapped deployments may still run on the documented fallback estimate.
    # A BYOK run is exempt from the USD ceilings, so it has no use for the platform price: a
    # BYOK-only workspace with no PLATFORM_LLM_PRICE_* must still be able to start. Decided once,
    # above, from stored settings: nothing the client sends can claim to be BYOK. A selectable
    # own-account CLI choice is exempt the same way: its subscription, not the platform, pays.
    _price_gate(session, actor, gateway, byok)
    if not idempotency_key or len(idempotency_key) > 128:
        raise PlatformError("validation_error", "Idempotency-Key is required")
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"agent:{actor.tenant_id}:{actor.user_id}"},
    )
    previous = session.scalar(
        select(Job).where(
            Job.tenant_id == actor.tenant_id,
            Job.actor_id == actor.user_id,
            Job.kind == JOB_KIND,
            Job.idempotency_key == idempotency_key,
        )
    )
    payload = {"task_type": task_type, "inputs": inputs}
    if previous:
        from mytutoros.platform.events.outbox import request_digest

        ref = ResourceRef(
            previous.resource_kind,
            previous.resource_id,
            previous.resource_tenant_id,
            previous.resource_owner_id,
        )
        if previous.request_digest != request_digest([JOB_KIND, ref, payload]):
            raise PlatformError("idempotency_conflict")
        return view(session, actor, owned(session, actor, previous.resource_id))
    # A run on the caller's own key is paid by them, so no platform quota stops it. The per-run
    # budget, the request rate limiter and tenant isolation are not quotas and still apply.
    # The spend caps are the one exception: a BYOK turn still counts tokens against the
    # resolved caps, but never platform USD, so its USD checks are skipped.
    spend_rows = spend_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    if not byok:
        # The allowance is a saved setting now; the counting rules live in the helper.
        daily_limit, _ = run_limits.daily_task_limit(
            policy_rows, byok=byok, platform_default=gateway.policy.daily_tasks
        )
        _enforce_daily_task_count(session, actor, daily_limit)
    _enforce_spend_caps(session, actor, spend_rows, limits, byok=byok)
    if not byok:
        # The global ceilings are checked under their own lock, taken after the per-user lock so
        # concurrent starts share one lock order. It is global, not per user, because the daily
        # and monthly spend it protects is summed over every tenant.
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
            {"scope": "agent:global-spend"},
        )
        _enforce_global_caps(session, limits.as_policy())

    conversation_id = inputs.get("conversation_id")
    if conversation_id:
        # The conversation row commits with the task, so a stored conversation always
        # has its first turn. Home and lesson chats file their conversation under their own
        # surface; a conversation already filed under another one is refused.
        ensure_conversation(
            session,
            actor,
            conversation_id,
            kind={"home_chat": HOME_KIND, "learner_chat": LESSON_KIND}.get(task_type),
        )
    from . import modes

    row = AgentTask(
        id=uuid4(),
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        task_type=task_type,
        inputs=inputs,
        conversation_id=UUID(str(conversation_id)) if conversation_id else None,
        last_mode=modes.start_mode_for(task_type),
        scope=scope_from_inputs(inputs) or None,
    )
    # The resolver must see the pending object before enqueue authorization, but
    # defer its FK insert until the foundation job exists.
    session.info.setdefault("agent_pending", {})[row.id] = row
    try:
        job = enqueue_job(
            session,
            actor,
            JOB_KIND,
            ResourceRef("agent_task", row.id, row.tenant_id, row.user_id),
            idempotency_key,
            payload,
        )
        row.job_id = job.id
        session.add(row)
        session.flush()
    finally:
        session.info["agent_pending"].pop(row.id, None)
    return view(session, actor, row)


def get_task(session, actor, task_id):
    return view(session, actor, owned(session, actor, task_id))


def cancel_task(session, actor, task_id):
    row = owned(session, actor, task_id)
    cancel_job(session, actor, row.job_id)
    return view(session, actor, row)


def _snapshot_proposal(loaded, recorder, creation_recorder, path_recorder):
    """The proposal this run staged, if any: the first recorder that holds one. Pure."""
    # The task row is the proposal's durable identity: the API id is exactly the id accept and
    # discard resolve.
    proposal = recorder.snapshot(proposal_id=loaded.task_id) if recorder is not None else None
    if proposal is None and creation_recorder is not None:
        proposal = creation_recorder.snapshot(proposal_id=loaded.task_id)
    if proposal is None and path_recorder is not None:
        proposal = path_recorder.snapshot(proposal_id=loaded.task_id)
    return proposal


def _trace_input(loaded):
    """The learner's own words, as the run's root input. The chat tasks send them as ``message``;
    ``prompt`` is the older field and was the only one read here."""
    if loaded.prompt:
        return loaded.prompt
    # A turn the server started carries no learner words, so its root has no input either.
    if loaded.inputs.get("turn"):
        return None
    return loaded.inputs.get("message") or None


def _finish_trace(traced, outcome, *, engine, mode, model, budget):
    """Close the run's root observation with its final state; a no-op when tracing is off.

    The root carries the final answer (hashed unless content tracing is on), the status and the
    error code, the usage and cost, the model, the provider kind (``byok`` when the learner's own
    key paid, otherwise ``platform``), the engine and mode, and the limits the run applied. The
    run's online scores are written from the same call.
    """
    if traced is None:
        return
    usage = outcome.usage or {}
    provider = "byok" if usage.get("billing") == "byok" else "platform"
    ok = outcome.status == "ok"
    traced.finish(
        output=((outcome.proposal or {}).get("text") or "") if ok else None,
        status="ok" if ok else "error",
        error_code=None if ok else (outcome.code or "provider_unavailable"),
        usage=usage or None,
        cost_usd=usage.get("total_cost_usd"),
        model=model,
        metadata={"engine": engine, "mode": mode, "provider": provider},
        tool_budget=budget.tool_calls,
    )


@dataclass(frozen=True)
class LoadedTask:
    task_id: UUID
    task_type: str
    prompt: str
    context: dict
    # The job attempt's transaction bookkeeping, shared by every session the run opens.
    scope: JobScope
    user_id: UUID
    tenant_id: UUID
    inputs: dict
    # The authorized job actor (roles and permissions included), so turn-time settings reads
    # see the same admin/owner status the start gate did. Optional for test stubs.
    actor: object | None = None


class AgentTaskHandler(PhasedJobHandler):
    def __init__(self, gateway, factory, registry, storage, scanner, deletion_ledger):
        self.gateway = gateway
        self.factory = factory
        self.registry = registry
        self.storage = storage
        self.scanner = scanner
        self.deletion_ledger = deletion_ledger

    def _task(self, session, lease, *, check_access=True):
        if self.deletion_ledger is None:
            raise RuntimeError("Agent worker requires external deletion authority")
        self.deletion_ledger.require_ready()
        # A missing or mismatched row is corruption, not a revocation; only the
        # owned() check below reports withdrawn access.
        row = session.get(AgentTask, lease.resource.id)
        if (
            row is None
            or row.job_id != lease.job_id
            or row.task_type != lease.payload["task_type"]
            or row.inputs != lease.payload["inputs"]
        ):
            raise PlatformError("integrity_error", "Agent task does not match its job")
        return owned(session, lease.actor, row.id, check_access=check_access)

    def load(self, session, lease):
        scope = JobScope()
        tag(session, scope)
        row = self._task(session, lease, check_access=False)
        # The one full build of the turn, and the revocation gate before the run starts.
        context, _ = AgentContextAdapter().build(session, lease.actor, row.task_type, row.inputs)
        # Every run, whatever its mode or engine, starts knowing what this learner said about
        # themselves: their own rows only, read-only, within a fixed size.
        context = learner_profile.attach(session, lease.actor, row.task_type, context)
        # Their saved content style is a presentation preference, so it rides in the same
        # context: one read, then the prompt block and the tool narrowing use it.
        context = content_style.attach(session, lease.actor, row.task_type, context)
        return LoadedTask(
            row.id,
            row.task_type,
            row.inputs.get("prompt") or "",
            context,
            scope,
            row.user_id,
            row.tenant_id,
            dict(row.inputs),
            lease.actor,
        )

    def _pulse(self, loaded, lease):
        # Each renewal is its own short transaction so it never retains the Job row lock.
        with session_scope(self.factory) as current:
            current.info.update(
                platform_registry=self.registry,
                platform_storage=self.storage,
                platform_scanner=self.scanner,
            )
            current.info["deletion_ledger"] = self.deletion_ledger
            # The only session allowed to begin while a model call is in flight. It
            # commits before it returns and holds no row lock afterwards.
            tag(current, loaded.scope, heartbeat=True)
            try:
                heartbeat_job(current, lease)
            except PlatformError as error:
                # Only withdrawn access ends the job as a revocation; other
                # heartbeat errors keep their own meaning.
                if error.code in REVOKED_CODES:
                    raise AuthorizationRevoked() from error
                raise

    @contextmanager
    def _agent_session(self):
        """A short read transaction for the worker's own authorization checks."""
        with session_scope(self.factory) as current:
            current.info.update(
                platform_registry=self.registry,
                platform_storage=self.storage,
                platform_scanner=self.scanner,
            )
            current.info["deletion_ledger"] = self.deletion_ledger
            yield current

    def _record_usage(self, task_id, usage):
        """Persist usage from a failed attempt, which never reaches the write phase."""
        from mytutoros.platform.agent.gateway import platform_priced

        priced = platform_priced(usage)
        if not priced:
            return
        try:
            with session_scope(self.factory) as current:
                row = current.get(AgentTask, task_id, with_for_update=True)
                if row is None:
                    return
                row.usage = _merge_usage(row.usage, priced)
                current.flush()
        except Exception as error:
            # Accounting must not mask the original task failure.
            logger.warning(
                "Agent usage for task %s was not stored: %s", task_id, type(error).__name__
            )

    def _stop_retries(self, lease):
        """Make a deterministic task failure final without changing the dispatcher."""
        try:
            with session_scope(self.factory) as current:
                job = current.get(Job, lease.job_id, with_for_update=True)
                if job is None:
                    return
                job.max_attempts = max(job.attempt_count, 1)
                current.flush()
        except Exception as error:
            logger.warning(
                "Job %s retry policy was not updated: %s", lease.job_id, type(error).__name__
            )

    def _course_search(self, task):
        """A course-scoped search bound to this task's actor, handed to the search tool.

        The actor and course are resolved here, from the server-side task row, so a model-supplied
        course id can never widen the search. The tool turns any refusal into an unavailable
        message; nothing is caught here, so a real failure is visible as one.
        """

        def search(query, limit):
            from mytutoros.platform.agent.loop import resolve_course_id, task_actor
            from mytutoros.platform.search.course import search_course

            with session_scope(self.factory) as current:
                actor = task_actor(current, task)
                course_id, _ = resolve_course_id(current, actor, task)
                if not course_id:
                    return []
                return search_course(current, actor, course_id, query, limit)

        return search

    def _learner_access(self, task):
        """One callable for the learner tools, bound to the task row's actor and a fresh session.

        Each call opens its own short transaction, exactly like the course search, so no
        transaction is open while the model works. The actor is rebuilt from the task row on every
        call: a tool argument can name only an id that actor already owns, and the learner tools
        accept no actor or learner id at all.
        """

        def call(method, **kwargs):
            from mytutoros.platform.agent import loop
            from mytutoros.platform.agent.tools import learner_service

            with session_scope(self.factory) as current:
                current.info["platform_registry"] = self.registry
                current.info["platform_storage"] = self.storage
                current.info["platform_scanner"] = self.scanner
                current.info["deletion_ledger"] = self.deletion_ledger
                actor = loop.task_actor(current, task)
                return getattr(learner_service, method)(current, actor, **kwargs)

        return call

    def _auxiliary_completion(self, lease, emit, limits, conversation_model=None):
        """The completion for model calls outside the tool loop (quiz, LangGraph), for this run.

        A deployment gateway builds its completion from ``PLATFORM_LLM_*`` once; handing that to a
        run whose winning layer is a member or workspace key would bill the platform and ignore
        the key the member chose. So the run resolves its own layer here and builds the
        completion from it. A layer that cannot produce one yields ``None`` (the quiz tool and
        LangGraph then decline); it never falls back to the environment key. The key is never
        logged or returned.

        The conversation's own pin resolves first, exactly as the turn does: a pinned profile that
        cannot pay refuses here, so no quiz or LangGraph model call is paid by another layer.
        """
        if not getattr(self.gateway, "resolved_turns_enabled", False):
            return getattr(self.gateway, "completion", None)
        from .gateway import provider_settings_for
        from .provider import make_completion

        try:
            with self._agent_session() as current:
                resolved = resolve_turn(current, lease.actor, conversation_model)
        except PlatformError as error:
            payload = {"code": error.code}
            reason = (getattr(error, "details", {}) or {}).get("reason")
            if reason:
                payload["reason"] = reason
            emit("error", payload)
            raise
        try:
            return make_completion(
                provider_settings_for(resolved),
                max_tokens=int(limits.completion_max_tokens),
                timeout=float(limits.completion_timeout_seconds),
                member=resolved.billing == "byok",
            )
        except Exception:
            # The class of failure is not interesting and its text may echo a URL; the tools that
            # need a completion report that the model could not be reached.
            logger.warning("Auxiliary completion could not be built for this run")
            return None

    def _conversation_course(self, loaded):
        """``(course_id, draft)`` for the course this conversation's person created, or ``None``.

        Server-side only: it reads the person's own accepted create-course proposal on this
        conversation and re-checks ``course.edit``. Any failure is "no course", never a crash.
        """
        from mytutoros.platform.agent import creation
        from mytutoros.platform.agent.loop import task_actor
        from mytutoros.platform.courses.service import get_draft

        try:
            with self._agent_session() as current:
                actor = task_actor(
                    current, {"user_id": loaded.user_id, "tenant_id": loaded.tenant_id}
                )
                course_id = creation.conversation_course(
                    current, actor, loaded.inputs.get("conversation_id")
                )
                if course_id is None:
                    return None
                return course_id, get_draft(current, actor, course_id)
        except Exception:
            return None

    def _conversation_results(self, loaded):
        """What this conversation's person has already accepted: ``[{kind, id, title}]``.

        Read off their own task rows. A failure is "nothing accepted yet", never a crash.
        """
        from mytutoros.platform.agent import creation
        from mytutoros.platform.agent.loop import task_actor

        try:
            with self._agent_session() as current:
                actor = task_actor(
                    current, {"user_id": loaded.user_id, "tenant_id": loaded.tenant_id}
                )
                return creation.conversation_results(
                    current, actor, loaded.inputs.get("conversation_id")
                )
        except Exception:
            return []

    def _app_access(self, task):
        """``(kind, target_id) -> {kind, id, title}`` for ``app.open``, checked as the task's actor.

        Each call opens its own short transaction, like the course search. The actor is rebuilt from
        the task row, so an id the model names is only ever resolved against what that person can
        manage; a refusal is a ``PlatformError`` the tool turns into a plain answer.
        """

        def access(kind, target_id):
            from mytutoros.platform.agent.loop import task_actor
            from mytutoros.platform.agent.navigation import resolve_target

            with session_scope(self.factory) as current:
                actor = task_actor(current, task)
                return resolve_target(current, actor, kind, target_id)

        return access

    def _publish_remembered(self, session, row):
        """Tell the chat which facts this turn kept, once they are stored (the write phase)."""
        from .events import append_event

        kept = (row.output or {}).get("remembered") or []
        if not kept:
            return
        try:
            append_event(
                session,
                row.id,
                "remembered",
                {"items": kept},
                secrets=getattr(self.gateway, "secrets", ()),
            )
        except PlatformError:
            logger.warning("Remembered facts for task %s were not published", row.id)

    def _run_limits(self, loaded, lease):
        """This run's limits: the saved layers when they apply, otherwise the defaults.

        A member's own numbers apply only while their own key pays for the run; a platform-key
        run keeps the workspace limits (``run_limits.resolve``). The read is one short query; a
        database that cannot answer leaves the defaults, which are the tighter numbers, in place.
        """
        from . import run_limits

        try:
            with self._agent_session() as current:
                # The conversation's pin decides which layer pays, so it decides the limits too. It
                # counts only where the run resolves its own credential, as the run does.
                pin = (
                    (getattr(loaded, "inputs", None) or {}).get("conversation_model")
                    if getattr(self.gateway, "resolved_turns_enabled", False)
                    else None
                )
                byok = key_source(current, lease.actor, pin) in BYOK_SOURCES
                return run_limits.resolve(
                    current,
                    tenant_id=loaded.tenant_id,
                    user_id=loaded.user_id,
                    task_type=loaded.task_type,
                    byok=byok,
                )
        except Exception:
            logger.warning("Run limits could not be read; the defaults apply for this task")
            return run_limits.defaults_for(loaded.task_type)

    def _run_tool_task(self, loaded, lease, envelope=None):
        from mytutoros.platform.agent.loop import run_platform_agent
        from mytutoros.platform.agent.navigation import NavigationRecorder
        from mytutoros.platform.agent.proposals import ProposalRecorder
        from mytutoros.platform.agent.surfaces import mint_surface_id, stored_surface
        from mytutoros.platform.agent.tools import build_agent_tools
        from mytutoros.platform.agent.tools.a2ui_tools import accepted_surface
        from mytutoros.runtime.agentic.usage import UsageTracker

        require = getattr(self.gateway, "require_tool_runtime", None)
        if require is None:
            require = self.gateway.require_available
        try:
            require()
        except PlatformError as error:
            self._store_event(loaded.task_id, "error", {"code": error.code}, loaded.scope)
            raise

        tool_calls = 0
        # The question a turn asked, kept so a reload can draw the card again. The event is
        # what the client sees live; this copy is what the turn stores.
        asked: dict = {}
        # The quiz card a turn presented and the verdicts it gave, kept on the turn so the lesson
        # thread read draws them again. The last valid card stands, as the live transport keeps one.
        shown: dict = {}
        verdicts: list = []

        # Streamed chunks are checked across event boundaries; see ``DeltaGuard``.
        guard = DeltaGuard(getattr(self.gateway, "secrets", ()))

        def emit(event_type, payload):
            nonlocal tool_calls
            if not guard.allows(event_type, payload):
                return
            if event_type == "tool_call":
                tool_calls += 1
            elif event_type == "ask_user" and isinstance(payload, dict):
                question = str(payload.get("question") or "").strip()
                if question:
                    asked["question"] = question[:2000]
                    asked["options"] = [
                        str(option)[:200]
                        for option in (payload.get("options") or [])
                        if str(option).strip()
                    ][:5]
            elif event_type == "quiz" and isinstance(payload, dict):
                card = stored_quiz(payload)
                if card is not None:
                    shown[QUIZ_KEY] = card
            elif event_type == "quiz_result" and isinstance(payload, dict):
                verdict = stored_quiz_result(payload)
                if verdict is not None and len(verdicts) < MAX_QUIZ_RESULTS:
                    verdicts.append(verdict)
            self._store_event(loaded.task_id, event_type, payload, loaded.scope)
            # A mode switch moves the task row's provenance with the event (item 79), so
            # the history list filters by the mode the run ended in, not only its start.
            if (
                event_type == "status"
                and isinstance(payload, dict)
                and payload.get("code") == "mode_changed"
                and payload.get("to") in ("chat", "build", "teach")
            ):
                self._record_last_mode(loaded.task_id, payload["to"])

        def pulse():
            self._pulse(loaded, lease)

        usage = UsageTracker()
        limits = self._run_limits(loaded, lease)
        record = self._envelope_record(loaded, envelope)
        # The tutor's own-account CLI choice (0.0.8 slice 2b): when one is saved,
        # this turn runs on that backend instead of the provider engines. A choice
        # that is no longer selectable refuses closed — no silent provider
        # fallback — and with no saved choice the path below is unchanged.
        saved_backend = self._saved_tutor_backend(loaded)
        if saved_backend is not None:
            return self._run_cli_backend_task(loaded, lease, emit, limits, record, saved_backend)
        recorder = None
        if loaded.task_type in WRITE_TASK_TYPES:
            course = loaded.context.get("course") or {}
            recorder = ProposalRecorder(
                course_id=str(course.get("id")),
                base_revision=int(loaded.context.get("revision") or course.get("revision") or 0),
                base_content=course,
            )
        creation_recorder = None
        path_recorder = path_access = None
        build_course_id = None
        context = loaded.context
        if loaded.task_type in {"home_chat", "recommend"}:
            # A chat can start a course, or keep building the one its own conversation made. The
            # course is found here from the person's own accepted proposal, never from the model.
            from mytutoros.platform.agent import creation
            from mytutoros.platform.agent.path_proposals import PathAccess, PathRecorder

            # One proposal per turn: the recorders share a slot, the first to stage claims it.
            slot = creation.ProposalSlot()
            creation_recorder = creation.CourseCreationRecorder(slot=slot)
            path_access = PathAccess(self._agent_session, loaded.user_id, loaded.tenant_id)
            path_recorder = PathRecorder(path_access, slot=slot)
            bound = self._conversation_course(loaded)
            if bound is not None:
                build_course_id, draft = bound
                recorder = ProposalRecorder(
                    course_id=str(build_course_id),
                    base_revision=int(draft.get("revision") or 0),
                    base_content=draft,
                    slot=slot,
                )
                context = {
                    **loaded.context,
                    "course": creation.model_view(draft),
                    "revision": draft.get("revision"),
                }
            # What this conversation already accepted, so "open it" and "add a module" need no
            # second question. Shown to the model; ``app.open`` still checks each id when used.
            accepted = self._conversation_results(loaded)
            if accepted:
                context = {**context, "accepted": accepted}
        navigations = NavigationRecorder() if loaded.task_type == "home_chat" else None
        memory_recorder = None
        if loaded.task_type in {"home_chat", "learner_chat"}:
            # The context says whether personalization was on when the turn began; the
            # write phase reads the switch again before it stores anything. A turn the
            # server started has no learner words to quote, so nothing can be staged.
            message = None if loaded.inputs.get("turn") else loaded.inputs.get("message")
            memory_recorder = MemoryRecorder(
                message,
                enabled=loaded.context.get("personalization"),
                max_remembered=int(limits.max_remembered),
            )
        task = {
            "task_type": loaded.task_type,
            "user_id": loaded.user_id,
            "tenant_id": loaded.tenant_id,
            "course_id": loaded.inputs.get("course_id") or build_course_id,
            "build_course_id": build_course_id,
            "inputs": loaded.inputs,
            "prompt": loaded.prompt,
        }
        complete = self._auxiliary_completion(
            lease, emit, limits, (loaded.inputs or {}).get("conversation_model")
        )
        a2ui_enabled = PlatformSettings().agent_a2ui_enabled
        if a2ui_enabled:
            # V5: the surface id is the server's, minted from this task row, never the model's.
            # One surface per turn, so the minted id has the fixed ``-1`` suffix.
            context = {**context, "surface_id": mint_surface_id(loaded.task_id)}
        tools = build_agent_tools(
            loaded.task_type,
            context=context,
            recorder=recorder,
            creation_recorder=creation_recorder,
            path_recorder=path_recorder,
            path_access=path_access,
            complete=complete,
            emit=emit,
            usage=usage,
            memory_recorder=memory_recorder,
            course_search=self._course_search(task),
            learner_access=self._learner_access(task),
            app_access=self._app_access(task),
            navigations=navigations,
            max_quiz_blocks=int(limits.max_quiz_blocks),
            a2ui_enabled=a2ui_enabled,
        )
        # The style may only choose among the tools the allowlist and the platform flag already
        # mounted: this drops the visual surface for text-first and adds nothing for any style.
        tools = content_style.narrow_tools(context.get(content_style.KEY), tools)
        budget = limits.as_budget()
        from .deepagents_runner import (
            deepagents_fallback_reason,
            engine_name,
            run_deepagents_agent,
        )
        from .langgraph_runner import run_langgraph_agent, uses_langgraph

        # LangGraph's model calls go through the same completion, so it runs only when this run
        # has one built from its own resolved credential.
        langgraph = complete is not None and uses_langgraph(loaded.task_type, self.gateway)
        # deepagents is the default engine. `loop`/`tool_loop` and `langgraph` are explicit opt-in
        # fallbacks; an engine that cannot serve this task falls back to the label loop rather than
        # failing the run, and the reason is recorded on the run.
        requested = engine_name()
        fallback = None if langgraph else deepagents_fallback_reason(loaded.task_type)
        deepagents = not langgraph and requested == "deepagents" and fallback is None
        engine = "deepagents" if deepagents else "langgraph" if langgraph else "tool_loop"
        if fallback is not None:
            logger.warning(
                "deepagents cannot serve %s (%s); using the label loop",
                loaded.task_type,
                fallback,
            )
            emit("status", {"code": "engine_fallback", "reason": fallback})
        mode = mode_for_task_type(loaded.task_type)
        # One trace per run, whichever engine runs it. The caller owns the context so the model
        # calls and tool calls the engine opens nest under the run's ``agent`` observation.
        # ``build_tracer`` applies the tenant's opt-out and degrades to the no-op tracer when
        # tracing is off, unconfigured or production without the explicit review switch.
        tracer = build_tracer(tenant_id=loaded.tenant_id)
        try:
            with tracer.run(
                run_id=str(loaded.task_id),
                task_type=loaded.task_type,
                tenant_id=loaded.tenant_id,
                user_id=loaded.user_id,
                session_id=loaded.inputs.get("conversation_id"),
                tags=[f"task:{loaded.task_type}", f"engine:{engine}", f"mode:{mode}"],
                metadata={
                    "course_id": str(loaded.inputs.get("course_id") or "") or None,
                    "engine": engine,
                    "engine_fallback": fallback,
                    "mode": mode,
                    "run_limits": dict(limits.values),
                    "limits_kind": limits.kind,
                },
                input=_trace_input(loaded),
            ) as traced:
                if deepagents:
                    outcome = asyncio.run(
                        run_deepagents_agent(
                            task,
                            tools,
                            budget,
                            client=getattr(self.gateway, "tool_client", None),
                            session_factory=self._agent_session,
                            context=context,
                            pulse=pulse,
                            emit=emit,
                            record=record,
                            usage=usage,
                            model=getattr(self.gateway, "model", None),
                            limits=limits,
                            tracer_run=traced,
                            task_id=loaded.task_id,
                        )
                    )
                elif langgraph:
                    outcome = asyncio.run(
                        run_langgraph_agent(
                            task,
                            tools,
                            budget,
                            completion=complete,
                            session_factory=self._agent_session,
                            context=context,
                            pulse=pulse,
                            emit=emit,
                            usage=usage,
                            model=getattr(self.gateway, "model", None),
                            limits=limits,
                            tracer_run=traced,
                        )
                    )
                else:
                    outcome = asyncio.run(
                        run_platform_agent(
                            task,
                            tools,
                            budget,
                            session_factory=self._agent_session,
                            client=getattr(self.gateway, "tool_client", None),
                            context=context,
                            pulse=pulse,
                            emit=emit,
                            record=record,
                            usage=usage,
                            tracer_run=traced,
                            limits=limits,
                        )
                    )
                if traced is not None and outcome.status == "ok":
                    # The proposal the person will accept or discard, as it is staged, with its kind
                    # and summary. The summary is text, so it is hashed like the rest unless content
                    # tracing is on.
                    staged = _snapshot_proposal(loaded, recorder, creation_recorder, path_recorder)
                    if staged is not None:
                        traced.event(
                            name="proposal_staged",
                            input=staged.get("summary") or "",
                            metadata={"kind": staged.get("kind"), "status": staged.get("status")},
                        )
                _finish_trace(
                    traced,
                    outcome,
                    engine=engine,
                    mode=mode,
                    model=getattr(usage, "model", None) or getattr(self.gateway, "model", None),
                    budget=budget,
                )
        finally:
            # Flush per run on a background thread (item 479): the exporter's network
            # round trip used to delay the final content frame and this worker's next
            # claim. The worker drains queued flushes at shutdown instead.
            tracer.flush_async()
        if outcome.status != "ok":
            code = outcome.code or "provider_unavailable"
            payload = {"code": code}
            for event in outcome.events or []:
                # A wall-clock stop records {"reason": "time"}; keep that detail.
                if event.get("type") == "error" and event.get("reason"):
                    payload["reason"] = event["reason"]
                    if event.get("status"):
                        payload["status"] = event["status"]
            emit("error", payload)
            # Tokens were spent even though the task failed; they still count against
            # the daily cap and must survive the failed job (which has no write phase).
            self._record_usage(loaded.task_id, outcome.usage)
            if code in _NO_RETRY_CODES:
                self._stop_retries(lease)
            raise PlatformError(code)
        text = (outcome.proposal or {}).get("text") or ""
        # The task row is the proposal's durable identity: the API id is exactly the
        # id accept and discard resolve.
        proposal = _snapshot_proposal(loaded, recorder, creation_recorder, path_recorder)
        output = {"text": text}
        if a2ui_enabled:
            # The surface the turn rendered, stored with the reply so a reload draws it again.
            # Absent means none: a row without ``ui`` reads exactly as it did before the flag.
            surface = accepted_surface(tools)
            if surface is not None:
                stored = stored_surface(surface)
                if stored is not None:
                    output["ui"] = stored
        if asked:
            # The card the turn showed, stored with the turn so the thread read can redraw it.
            output["ask_user"] = dict(asked)
            if not text:
                # The history read carries only ``text``; a turn that asked and said nothing
                # else stores the question so the next turn knows what the answer is for.
                output["text"] = asked["question"]
        if QUIZ_KEY in shown:
            # The card this turn presented, stored with this turn so the thread read can redraw it.
            output[QUIZ_KEY] = shown[QUIZ_KEY]
        if verdicts:
            # The verdicts this turn gave, stored with this turn: the card may sit in an earlier one.
            output[RESULTS_KEY] = list(verdicts)
        if memory_recorder is not None and memory_recorder.facts:
            # Stored by the write phase, never here.
            output["remembered"] = memory_recorder.staged()
        if navigations is not None and navigations.items:
            # The buttons the turn offered, kept so a reload draws them again.
            output["navigations"] = navigations.staged()
        if proposal is not None:
            # Stored on the task, never applied here. A person accepts it later.
            output["proposal"] = proposal
            from .proposals import event_payload

            emit("proposal", event_payload(proposal))
        try:
            output = validate_output(
                loaded.task_type, output, max_remembered=int(limits.max_remembered)
            )
        except PlatformError:
            # A model answer that fails the output contract is deterministic; the
            # tokens that produced it were still spent.
            emit("error", {"code": "validation_error"})
            self._record_usage(loaded.task_id, outcome.usage)
            self._stop_retries(lease)
            raise
        # The learner surfaces read the answer from the event log, so a learner
        # chat or home chat task publishes its final text the same way the turn
        # gateway does. Other tool tasks keep their existing event sequence: a
        # proposal task reports through `proposal`, not as chat text.
        # Emitted only after the output contract holds, so a rejected answer never
        # reaches a reader as if it were final.
        if loaded.task_type in {"learner_chat", "home_chat"} and text:
            emit("content", {"text": text})
        from mytutoros.platform.agent.gateway import platform_priced

        usage_out = platform_priced(outcome.usage) or {
            "total_tokens": 0,
            "total_cost_usd": 0,
        }
        provenance = {
            "adapter_version": (
                "deepagents-v1" if deepagents else "langgraph-v1" if langgraph else "tool-loop-v1"
            ),
            "task_type": loaded.task_type,
            "tool_calls": tool_calls,
        }
        if fallback is not None:
            # The requested engine could not serve this task; the label loop answered instead.
            provenance["engine_fallback"] = fallback
        extra = getattr(outcome, "extra_provenance", None) or {}
        if isinstance(extra, dict) and isinstance(extra.get("provenance"), dict):
            # Flag-on runtime record (item 77 slice C, memo §4.3/§8): the modes the run ran
            # under and the agents it compiled. Metadata only; absent on the default path.
            provenance.update(extra["provenance"])
        return output, usage_out, provenance

    def _saved_tutor_backend(self, loaded):
        """The run owner's saved CLI tutor backend, or ``None`` for the provider path.

        One short read-only transaction, like ``_run_limits``. A read that fails
        (no database, no table yet) leaves the provider path in place rather
        than guessing a choice: the choice is a saved setting, and the query is
        scoped to the task row's own tenant and user, so nothing here can cross
        an actor boundary. The job's authorized actor carries its roles and
        permissions, so the admin/owner workspace fallback matches the start gate;
        a stub without an actor is treated as a member (own row only, item 538).
        """
        from . import cli_backend
        from .settings_service import Actor

        try:
            with self._agent_session() as current:
                job_actor = getattr(loaded, "actor", None)
                actor = Actor(
                    user_id=loaded.user_id,
                    tenant_id=loaded.tenant_id,
                    roles=frozenset(getattr(job_actor, "roles", ()) or ()),
                    permissions=frozenset(getattr(job_actor, "permissions", ()) or ()),
                )
                return cli_backend.saved_choice(current, actor)
        except Exception:
            logger.warning(
                "Saved tutor backend for task %s could not be read; the provider path applies",
                loaded.task_id,
            )
            return None

    def _run_cli_backend_task(self, loaded, lease, emit, limits, record, saved):
        """One turn on the saved own-account CLI backend (0.0.8 slice 2b).

        The backend owns the model loop; the product streams its native events
        onto the run's event log and stores the final text as the turn's answer.
        No proposal, quiz or surface is staged — the CLI turn is chat-only until
        the product-tool parity slice (design 83, P5) lands.
        """
        from . import cli_backend

        outcome = asyncio.run(
            cli_backend.run_backend_turn(
                task_type=loaded.task_type,
                inputs=loaded.inputs,
                backend_id=saved["id"],
                model=saved.get("model"),
                conversation_id=loaded.inputs.get("conversation_id"),
                emit=emit,
                record=record,
                content_style=loaded.context.get(content_style.KEY),
            )
        )
        if outcome.status != "ok":
            code = outcome.code or "provider_unavailable"
            payload = {"code": code}
            for event in outcome.events or []:
                if event.get("type") == "error" and event.get("reason"):
                    payload["reason"] = event["reason"]
            emit("error", payload)
            # A refused backend or a failed CLI run spent no platform tokens, so
            # there is nothing to record; a deterministic failure does not retry.
            if code in _NO_RETRY_CODES:
                self._stop_retries(lease)
            raise PlatformError(code)
        text = (outcome.proposal or {}).get("text") or ""
        try:
            output = validate_output(
                loaded.task_type, {"text": text}, max_remembered=int(limits.max_remembered)
            )
        except PlatformError:
            # The CLI's answer satisfies the same output contract a provider
            # answer must; deterministic, so it does not retry.
            emit("error", {"code": "validation_error"})
            self._stop_retries(lease)
            raise
        # The learner surfaces read the answer from the event log, exactly like
        # the provider engines' tail above.
        if loaded.task_type in {"learner_chat", "home_chat"} and text:
            emit("content", {"text": text})
        provenance = {
            "adapter_version": "cli-backend-v1",
            "task_type": loaded.task_type,
            "tool_calls": 0,
            "engine": cli_backend.ENGINE,
            "backend": saved["id"],
        }
        if saved.get("model"):
            provenance["backend_model"] = saved["model"]
        # The subscription turn is not priced per token: no platform usage is
        # recorded and no USD cap applies to it (design 83, "Failure, fallback
        # and cost").
        return output, {"total_tokens": 0, "total_cost_usd": 0}, provenance

    def run(self, loaded, lease):
        """One task attempt, wrapped in the run envelope the activity drawer reads.

        The envelope opens where the engine actually starts - after the credential and the model
        are resolved - so a task refused before that point publishes its error and nothing else,
        which is the client contract the turn tests pin. Both telemetry events go through
        ``_store_event`` and are excluded from the chat stream by ``list_events``: they are the
        drawer's rows, not narration. The finished event carries the measured usage.
        """
        envelope = {"started": False}
        started = time.monotonic()
        try:
            if loaded.task_type in TOOL_TASK_TYPES:
                result = self._run_tool_task(loaded, lease, envelope=envelope)
            else:
                result = self._run_turn_task(loaded, lease, envelope=envelope)
        except PlatformError as error:
            if envelope["started"]:
                self._emit_run_finished(loaded, started, code=error.code)
            raise
        except BaseException:
            if envelope["started"]:
                # A crash is still a finished run; the code stays generic on purpose.
                self._emit_run_finished(loaded, started, code="internal_error")
            raise
        if envelope["started"]:
            self._emit_run_finished(loaded, started, usage=result[1], provenance=result[2])
        return result

    def _emit_input(self, loaded):
        """The user's own message, once, for the drawer. Never called for an empty prompt."""
        text = (loaded.prompt or "").strip()
        if not text:
            return
        # The learner's, or the author's, own words; they are already on the task row, so this
        # is a pointer for the drawer, not a second copy of something private.
        self._store_event(loaded.task_id, "input", {"kind": "message", "text": text}, loaded.scope)

    def _open_envelope(self, loaded, envelope, payload=None):
        """Write ``run.started`` (and the message) once, and mark the envelope open."""
        if envelope is not None and envelope.get("started"):
            return
        if payload is None:
            from . import modes

            payload = {
                "mode": modes.mode_for_task_type(loaded.task_type),
                "task_type": loaded.task_type,
            }
            model = getattr(self.gateway, "model", None)
            if model:
                payload["model"] = model
            engine = getattr(self.gateway, "engine", None)
            if engine:
                payload["engine"] = engine
        # Run grouping is the ``run.started``/``run.finished`` pair (item 79, e1257):
        # ``agent.started``/``agent.finished`` are sub-agent delegations only, never the
        # top-level run. Every event of this run still carries span_id = task id by
        # default, and a delegation's events nest under it.
        self._store_event(loaded.task_id, "run.started", payload, loaded.scope)
        self._emit_input(loaded)
        if envelope is not None:
            envelope["started"] = True

    def _envelope_record(self, loaded, envelope):
        """The telemetry sink a runner writes through: envelope rows, never turn narration."""

        def record(event_type, payload):
            if event_type == "run.started":
                self._open_envelope(loaded, envelope, payload)
                return
            self._store_event(loaded.task_id, event_type, payload, loaded.scope)

        return record

    def _emit_run_finished(self, loaded, started, usage=None, provenance=None, code=None):
        """Close the envelope with the measured usage, never an estimate."""
        numeric = usage if isinstance(usage, dict) else {}
        payload = {
            "status": "failed" if code else "ok",
            "duration_ms": int(round((time.monotonic() - started) * 1000)),
        }
        if code:
            payload["code"] = code
        if numeric.get("total_tokens") is not None:
            payload["tokens"] = numeric["total_tokens"]
        if numeric.get("total_cost_usd") is not None:
            payload["cost_usd"] = numeric["total_cost_usd"]
        if isinstance(provenance, dict):
            if provenance.get("tool_calls") is not None:
                payload["tool_calls"] = provenance["tool_calls"]
            if provenance.get("engine_fallback"):
                payload["engine_fallback"] = provenance["engine_fallback"]
            # The own-account CLI turn names its engine and backend here too.
            if provenance.get("engine"):
                payload["engine"] = provenance["engine"]
            if provenance.get("backend"):
                payload["backend"] = provenance["backend"]
        self._store_event(loaded.task_id, "run.finished", payload, loaded.scope)

    def _run_turn_task(self, loaded, lease, envelope=None):

        limits = self._run_limits(loaded, lease)

        def pulse():
            self._pulse(loaded, lease)

        def emit(event_type, payload):
            # The gateway calls this only between model calls, so each event gets its own
            # short transaction and no transaction is open while the model runs.
            self._store_event(loaded.task_id, event_type, payload, loaded.scope)

        # Resolve this run's own credential before the legacy turn host starts, so the tool-free
        # task types are charged to the same layer they report. A test gateway that does not
        # support it keeps its own run signature.
        resolved = None
        supports_resolved = bool(getattr(self.gateway, "resolved_turns_enabled", False))
        if supports_resolved:
            try:
                with self._agent_session() as current:
                    resolved = resolve_turn(
                        current,
                        lease.actor,
                        (getattr(loaded, "inputs", None) or {}).get("conversation_model"),
                    )
            except PlatformError as error:
                payload = {"code": error.code}
                reason = (getattr(error, "details", {}) or {}).get("reason")
                if reason:
                    payload["reason"] = reason
                emit("error", payload)
                raise
        # The credential resolved, so a run is really starting: the drawer's envelope opens here.
        self._open_envelope(loaded, envelope)
        kwargs = {"resolved": resolved} if supports_resolved else {}
        # The legacy host reads a policy for its input cap, deadline and usage check; give it this
        # run's resolved numbers instead of the deployment-wide defaults.
        policy = limits.as_policy()
        if supports_resolved:
            kwargs["policy"] = policy
        output, usage, provenance = self.gateway.run(
            lease.actor,
            loaded.task_type,
            loaded.context,
            loaded.prompt,
            str(loaded.task_id),
            pulse,
            emit=emit,
            guard=loaded.scope,
            **kwargs,
        )
        output = validate_output(
            loaded.task_type, output, max_remembered=int(limits.max_remembered)
        )
        policy.check_usage(usage, own_key=bool(resolved is not None and resolved.billing))
        return output, usage, provenance

    def _record_last_mode(self, task_id, mode):
        """Move a task row's ``last_mode`` after a mode switch. Best effort, like the log."""
        try:
            with session_scope(self.factory) as current:
                row = current.get(AgentTask, task_id)
                if row is not None:
                    row.last_mode = mode
        except Exception as error:
            logger.warning(
                "Agent task %s last_mode was not updated: %s", task_id, type(error).__name__
            )

    def _store_event(
        self, task_id, event_type, payload, scope=None, span_id=None, parent_span_id=None
    ):
        """Store one event in its own short transaction. A failed write is logged and
        skipped; it never fails the job."""
        from .events import append_event

        try:
            with session_scope(self.factory) as current:
                if scope is not None:
                    tag(current, scope)
                append_event(
                    current,
                    task_id,
                    event_type,
                    payload,
                    secrets=getattr(self.gateway, "secrets", ()),
                    span_id=span_id,
                    parent_span_id=parent_span_id,
                )
        except Exception as error:
            # The class name only: a database error message can echo the payload.
            logger.warning(
                "Agent event %s for task %s was not stored: %s",
                event_type,
                task_id,
                type(error).__name__,
            )

    def write(self, session, lease, outcome):
        # Fresh transaction: lock the job, task and gate rows first, then authorize, so
        # the check reads committed state and a concurrent revoke waits for this write.
        # Dispatcher completion fences cancellation.
        _lock_for_write(session, lease)
        row = self._task(session, lease)
        authorize(session, lease.actor, "agent.run", lease.resource)
        row.output, usage, row.provenance = outcome
        row.usage = _merge_usage(row.usage, usage)
        if isinstance((row.output or {}).get("proposal"), dict):
            # The durable proposal row commits with the output it mirrors. The output
            # snapshot stays because the task view contract serves it; the proposal
            # table is what accept/discard/list read and update.
            from .proposals import record_task_proposal

            record_task_proposal(session, row)
        if isinstance((row.output or {}).get("remembered"), list):
            store_remembered(session, lease.actor, row)
            # The kept list is the one the chat shows, so it is published after the store.
            self._publish_remembered(session, row)
        session.flush()
        return {"task_id": str(row.id)}


def task_handler(gateway, factory, registry, storage=None, scanner=None, deletion_ledger=None):
    return AgentTaskHandler(gateway, factory, registry, storage, scanner, deletion_ledger)
