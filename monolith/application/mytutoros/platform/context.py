from dataclasses import dataclass
from uuid import UUID


@dataclass(frozen=True)
class ActorContext:
    user_id: UUID
    tenant_id: UUID
    session_id: UUID
    roles: frozenset[str] = frozenset()
    permissions: frozenset[str] = frozenset()


@dataclass(frozen=True)
class ResourceRef:
    kind: str
    id: UUID
    tenant_id: UUID
    owner_id: UUID | None = None


@dataclass(frozen=True)
class ResolvedResource:
    resource: ResourceRef
    allowed_actions: frozenset[str] = frozenset()
    cross_tenant_actions: frozenset[str] = frozenset()
