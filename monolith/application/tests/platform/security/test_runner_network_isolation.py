"""Runner sits on an internal, app-only network (post-#387 exposure 2).

Sandboxed code runs inside the runner container. It must have no egress
and no inbound reachability except from the app service: the runner
attaches only to ``sandbox-runner-network`` (``internal: true`` — no
NAT/gateway), while the app is dual-homed (existing bridge for
redis/pocketbase/host ports, runner network for the token-authenticated
``/exec`` path). On the previous single bridge the runner could reach
every peer and the internet.
"""

from __future__ import annotations

from pathlib import Path

import yaml

APP_ROOT = Path(__file__).resolve().parents[3]
RUNNER_NET = "sandbox-runner-network"
BRIDGE_NET = "mytutoros-network"


def _compose() -> dict:
    return yaml.safe_load((APP_ROOT / "docker-compose.yml").read_text(encoding="utf-8"))


def _networks_of(service: dict) -> set[str]:
    networks = service.get("networks") or []
    if isinstance(networks, dict):
        return set(networks)
    return set(networks)


def test_runner_attaches_only_to_internal_runner_network() -> None:
    services = _compose()["services"]
    runner_networks = _networks_of(services["sandbox-runner"])
    assert runner_networks == {RUNNER_NET}
    assert BRIDGE_NET not in runner_networks


def test_runner_network_is_internal() -> None:
    networks = _compose()["networks"]
    assert networks[RUNNER_NET].get("internal") is True


def test_app_is_dual_homed_bridge_and_runner_network() -> None:
    services = _compose()["services"]
    app_networks = _networks_of(services["mytutoros"])
    assert {BRIDGE_NET, RUNNER_NET} <= app_networks


def test_no_other_service_joins_runner_network() -> None:
    services = _compose()["services"]
    members = {name for name, svc in services.items() if RUNNER_NET in _networks_of(svc)}
    assert members == {"mytutoros", "sandbox-runner"}


def test_runner_publishes_no_host_ports() -> None:
    services = _compose()["services"]
    assert not services["sandbox-runner"].get("ports")


def test_app_runner_url_stays_on_service_dns() -> None:
    services = _compose()["services"]
    env = services["mytutoros"].get("environment") or []
    if isinstance(env, dict):
        pairs = {f"{k}={v}" for k, v in env.items()}
    else:
        pairs = set(env)
    assert "MYTUTOROS_SANDBOX_RUNNER_URL=http://sandbox-runner:8900" in pairs
