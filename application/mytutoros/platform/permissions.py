from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user

_CROSS_ACTIONS = {"course.read", "release.read", "release.export", "asset.read"}
_CROSS_KINDS = {"course", "release", "asset"}


def authorize(session, actor, action, resource):
    current = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    registry = session.info.get("platform_registry")
    resolver = registry.resource_resolvers.get(resource.kind) if registry else None
    if resolver is None:
        raise PlatformError("not_found")
    resolved = resolver(session, current, resource.id)
    if isinstance(resolved, ResourceRef):
        resolved = ResolvedResource(resolved)
    if resolved is None or resolved.resource != resource:
        raise PlatformError("not_found")
    cross = resource.tenant_id != current.tenant_id
    if cross:
        if (
            resource.kind not in _CROSS_KINDS
            or action not in _CROSS_ACTIONS
            or action not in resolved.cross_tenant_actions
        ):
            raise PlatformError("not_found")
    elif action not in resolved.allowed_actions:
        raise PlatformError("forbidden")
    return None
