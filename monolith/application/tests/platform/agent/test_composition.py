"""The application composition root injects the turn host; the platform stays facade-free."""

import pytest

from mytutoros.platform.agent.adapters import StorageAdapter
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.errors import PlatformError

DOCS_PATHS = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}


def _endpoint_modules(routes):
    from starlette.routing import Mount

    for route in routes:
        endpoint = getattr(route, "endpoint", None)
        path = getattr(route, "path", None)
        if endpoint is not None and path not in DOCS_PATHS:
            yield path, endpoint.__module__
        nested = getattr(route, "original_router", None)
        if nested is not None:
            yield from _endpoint_modules(nested.routes)
        if isinstance(route, Mount):
            mounted = getattr(route.app, "routes", None)
            if mounted:
                yield from _endpoint_modules(mounted)
            else:
                # Static files or an opaque ASGI app: judge it by its own module.
                yield path, type(route.app).__module__


def test_gateway_fails_closed_without_injected_turn_host(tmp_path):
    async def complete(prompt, system):
        raise AssertionError("provider must not be reached without a turn host")

    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        StorageAdapter(tmp_path),
        complete,
        {"profile_id": "test", "model_id": "test"},
    )
    with pytest.raises(PlatformError) as refused:
        gateway.require_available()
    assert refused.value.code == "provider_unavailable"


@pytest.mark.integration
def test_composition_root_mounts_agent_router_and_no_upstream_router(pg_factory, tmp_path):
    from mytutoros.app.platform_agent import create_app, open_turn_host

    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    from mytutoros.platform.config import PlatformSettings

    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )

    schema = app.openapi()
    paths = set(schema["paths"])
    assert "/api/v1/agent/status" in paths
    assert "/api/v1/agent/tasks" in paths
    # The header is required by the service, so the OpenAPI contract must say so.
    for path in ("/api/v1/agent/tasks", "/api/v1/plans/{plan_id}/accept"):
        header = next(
            parameter
            for parameter in schema["paths"][path]["post"]["parameters"]
            if parameter["name"] == "Idempotency-Key" and parameter["in"] == "header"
        )
        assert header["required"] is True
    assert app.state.agent_gateway.turn_host_factory is open_turn_host
    endpoints = list(_endpoint_modules(app.routes))
    assert any(module == "mytutoros.platform.agent.router" for _, module in endpoints)
    foreign = [
        (path, module) for path, module in endpoints if not module.startswith("mytutoros.platform")
    ]
    assert foreign == []


def test_endpoint_modules_sees_mounted_sub_apps():
    from fastapi import FastAPI

    upstream = FastAPI()

    @upstream.get("/chat")
    def chat():
        return {}

    app = FastAPI()
    app.mount("/upstream", upstream)
    modules = [module for _, module in _endpoint_modules(app.routes)]
    assert __name__ in modules
    assert any(not module.startswith("mytutoros.platform") for module in modules)


def _foreign_endpoints(app):
    return [
        (path, module)
        for path, module in _endpoint_modules(app.routes)
        if not module.startswith("mytutoros.platform")
    ]


def test_boundary_check_fails_for_mounted_upstream_app():
    from fastapi import FastAPI

    from mytutoros.platform.agent.router import router

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    assert _foreign_endpoints(app) == []

    upstream = FastAPI()

    @upstream.get("/chat")
    def chat():
        return {}

    app.mount("/ws", upstream)
    assert ("/chat", __name__) in _foreign_endpoints(app)
