"""Per-kind authorisation for external-provider tools.

One function per provider kind, on purpose. The two kinds do not share an
authorisation rule:

* **MCP** is granted per *tool name* (``grant.mcp_tools``) for deployment
  servers, and by *ownership* for servers a user configured themselves;
* **CLI apps** will be granted per *app id* (``grant.cli_apps``) and are
  installed by an administrator, never self-service.

Collapsing both into one "allowed set" is what makes a CLI app accidentally
governed by an MCP whitelist. Keeping them as two named functions over the
same :class:`~mytutoros.runtime.providers.allowlist.Allowlist` type keeps the
shared plumbing (the deferred-tool manifest, the loader, the session's loaded
names) shared without pretending the policies are one policy.
"""

from __future__ import annotations

from collections.abc import Iterable

from mytutoros.runtime.providers.allowlist import Allowlist
from mytutoros.runtime.providers.scope import ToolScope


def authorize_mcp_tools(
    *,
    scope: ToolScope,
    user_grant: Allowlist,
    owned_names: Iterable[str] = (),
) -> Allowlist:
    """Which *deployment (shared)* MCP tool names *scope* may see and call.

    ``user_grant`` is the caller's ``grant.mcp_tools`` as an
    :class:`Allowlist` (unrestricted for administrators, and — by design —
    *empty* for a non-admin whose grant omits the field, so deployment
    servers fail closed).

    Servers the caller configured themselves are authorised by ownership at
    the pool level in ``view`` (identity-keyed), NOT by widening this shared
    name gate: bare-name widening let an owned tool name that collides with
    a deployment tool's wrapped name unlock that deployment tool (audit
    #67). ``owned_names`` is accepted for compatibility and deliberately
    ignored here.
    """
    del owned_names  # ownership authorisation is identity-keyed in view.py
    if scope.exclusive_capability:
        return Allowlist.of([])

    caller = Allowlist.of(scope.caller_whitelist)
    # A partner turn is gated by the partner's own configured filter. It must
    # not fall back to "unrestricted" implicitly: that is enforced where the
    # partner config is defined (its ``mcp_tools`` default denies), because a
    # deliberate ``None`` set by the owner is a legitimate "allow everything".
    shared_gate = caller if scope.is_partner else caller.narrow(user_grant)
    if shared_gate.is_unrestricted:
        return Allowlist.unrestricted()

    return shared_gate


__all__ = ["authorize_mcp_tools"]
