"""Application composition root for the product API and worker.

The platform domain code never imports the application facade. This module
builds the private upstream turn host and injects it into the platform agent
gateway, then exposes the same platform app factory.
"""

from types import SimpleNamespace

from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.app import create_app as create_platform_app


def open_turn_host(capability_registry, store):
    """Build the private facade for one platform agent turn."""
    from mytutoros.app.container import RuntimeRegistry
    from mytutoros.app.facade import MyTutorOSApp
    from mytutoros.app.service import TurnApplicationService
    from mytutoros.runtime.coordination import MemoryCoordinator
    from mytutoros.runtime.turn_engine import TurnEngine

    coordinator = MemoryCoordinator()
    runtimes = RuntimeRegistry(coordinator, "platform-private", TurnEngine(capability_registry))
    service = TurnApplicationService(SimpleNamespace(get=lambda: store), runtimes, coordinator)

    async def start():
        return None

    # Explicit private container avoids upstream global plugin discovery.
    app = MyTutorOSApp.__new__(MyTutorOSApp)
    app.workspace_id = ""
    app._turn_workspaces = {}
    app.container = SimpleNamespace(start=start)
    app.turns = service
    app.capabilities = capability_registry
    return app, runtimes


def agent_gateway():
    """Gateway with policy and provider read from the server environment."""
    return SDKGateway.from_environment(turn_host_factory=open_turn_host)


def create_app(settings=None, **kwargs):
    """Uvicorn factory for the product API with the upstream turn host injected."""
    if "agent_gateway" not in kwargs:
        kwargs["agent_gateway"] = agent_gateway()
    return create_platform_app(settings, **kwargs)


def worker_main():
    from mytutoros.platform.worker import main

    main(agent_gateway=agent_gateway())


if __name__ == "__main__":
    worker_main()
