"""Compile the shell context for GET /ui/context.

Composes identity facts (user, tenant, memberships, role_permissions), agent
readiness (the same source as /agent/status), and the server-owned catalogs in
`catalog.py` into one small, cacheable read. Learner content is never queried:
no notes, answers, memory text, or other learners' data (09-context-contract.md).
"""

import hashlib
import json

from sqlalchemy import select

from mytutoros.platform.identity.models import Membership, Tenant, User, utcnow
from mytutoros.platform.identity.service import role_permissions

from . import catalog


def _agent_capability(gateway_status):
    """`available`/`reason` straight from the gateway's own readiness read."""
    status = gateway_status or {"available": False, "reason": "disabled"}
    return {
        "available": bool(status.get("available")),
        "reason": status.get("reason"),
        "states": list(catalog.AGENT_STATES),
    }


def _modes(capabilities):
    modes = []
    learn = list(catalog.LEARN_SECTIONS)
    if capabilities["organization"]["manage"]:
        learn.append(catalog.ORGANIZATION_SECTION)
    modes.append({"key": "learn", "label": "Learn", "sections": learn})
    if capabilities["create"]:
        modes.append(
            {"key": "create", "label": "Create", "sections": list(catalog.CREATE_SECTIONS)}
        )
    modes.append(
        {"key": "discover", "label": "Discover", "sections": list(catalog.DISCOVER_SECTIONS)}
    )
    if capabilities["operate"]:
        modes.append(
            {"key": "operate", "label": "Operate", "sections": list(catalog.OPERATE_SECTIONS)}
        )
    return modes


def compile_context(session, actor, gateway_status):
    user = session.get(User, actor.user_id)
    tenant = session.get(Tenant, actor.tenant_id)
    role = next(iter(actor.roles))
    role_perms = role_permissions(role)
    agent = _agent_capability(gateway_status)
    # Create is compiled from the role's own permissions: on a personal tenant the
    # owner may draft courses; an invited organization learner may not.
    create = "course.edit" in role_perms
    manage = "organization.manage" in role_perms
    organization = tenant.kind == "organization" and manage
    capabilities = {
        "learn": "learning.read" in role_perms,
        "create": create,
        "publish": create and bool(user.email_verified),
        "discover": True,
        "operate": "platform.operator" in actor.permissions,
        "agent": agent,
        "organization": {
            "library": organization,
            "assignments": organization,
            "report": organization,
            "manage": organization,
        },
        "catalog": {"preview": True, "review": "per_listing", "report": True},
        "commerce_available": False,
    }
    memberships = session.execute(
        select(Membership, Tenant)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.user_id == actor.user_id, Membership.revoked_at.is_(None))
    ).all()
    etag = _etag(actor, user, agent)
    return {
        "schema_version": catalog.SCHEMA_VERSION,
        "as_of": utcnow().isoformat(),
        "etag": etag,
        "ttl_seconds": catalog.CONTEXT_TTL_SECONDS,
        "actor": {
            "user_id": str(user.id),
            "display_name": user.display_name,
            "email_verified": bool(user.email_verified),
            "is_operator": bool(user.is_operator),
        },
        "tenant": {
            "id": str(tenant.id),
            "kind": tenant.kind,
            "name": tenant.name,
            "role": role,
        },
        "memberships": [
            {
                "tenant_id": str(member.tenant_id),
                "name": member_tenant.name,
                "kind": member_tenant.kind,
                "role": member.role,
            }
            for member, member_tenant in memberships
        ],
        "capabilities": capabilities,
        "modes": _modes(capabilities),
        "labels": catalog.LABELS,
        "unsupported": [dict(row) for row in catalog.UNSUPPORTED],
    }


def _etag(actor, user, agent):
    basis = json.dumps(
        [
            str(actor.user_id),
            str(actor.tenant_id),
            sorted(actor.roles),
            sorted(actor.permissions),
            bool(user.email_verified),
            agent["available"],
            agent["reason"],
            catalog.CATALOG_REVISION,
        ],
        sort_keys=True,
    )
    return "ctx-" + hashlib.sha256(basis.encode("utf-8")).hexdigest()[:12]


def etag_matches(if_none_match, etag):
    """RFC 7232 comparison: weak tags, quotes and comma lists all accepted."""
    for candidate in if_none_match.split(","):
        candidate = candidate.strip()
        if candidate.startswith("W/"):
            candidate = candidate[2:]
        if candidate.strip('"') == etag:
            return True
    return False
