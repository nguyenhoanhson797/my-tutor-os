from dataclasses import dataclass, field
from typing import Callable


@dataclass
class PlatformRegistry:
    domains: dict = field(default_factory=dict)
    resource_resolvers: dict[str, Callable] = field(default_factory=dict)
    job_handlers: dict[str, object] = field(default_factory=dict)
    routes: set = field(default_factory=set)
    asset_usage_verifiers: dict[str, Callable] = field(default_factory=dict)
    asset_release_resolvers: dict[str, Callable] = field(default_factory=dict)

    def register_domain(
        self,
        name,
        router,
        resource_resolvers=None,
        job_handlers=None,
        *,
        asset_usage_verifiers=None,
        asset_release_resolvers=None,
    ):
        resource_resolvers, job_handlers = resource_resolvers or {}, job_handlers or {}
        asset_usage_verifiers = asset_usage_verifiers or {}
        asset_release_resolvers = asset_release_resolvers or {}
        routes = {
            (method, route.path)
            for route in router.routes
            for method in getattr(route, "methods", [])
        }
        if (
            name in self.domains
            or self.routes & routes
            or self.resource_resolvers.keys() & resource_resolvers.keys()
            or self.job_handlers.keys() & job_handlers.keys()
            or self.asset_usage_verifiers.keys() & asset_usage_verifiers.keys()
            or self.asset_release_resolvers.keys() & asset_release_resolvers.keys()
        ):
            raise ValueError("Duplicate domain, route, resource kind or job kind")
        self.domains[name] = router
        self.routes.update(routes)
        self.resource_resolvers.update(resource_resolvers)
        self.job_handlers.update(job_handlers)
        self.asset_usage_verifiers.update(asset_usage_verifiers)
        self.asset_release_resolvers.update(asset_release_resolvers)
