"""Every API router module that defines an APIRouter is mounted by a module manifest."""

from pathlib import Path
import re

from mytutoros.modules.catalog import manifests

ROUTERS = Path(__file__).resolve().parents[2] / "mytutoros" / "api" / "routers"
# Mounted by hand in mytutoros/api/module_routes.py, after the manifest routes.
MOUNTED_DIRECTLY = {"modules"}


def test_every_router_module_is_mounted_by_a_manifest_or_listed_as_direct():
    defines_router = {
        path.stem
        for path in ROUTERS.glob("*.py")
        if re.search(r"^\w+ = APIRouter\(", path.read_text(encoding="utf-8"), re.MULTILINE)
    }
    mounted = {
        route["reference"].split(":", 1)[0].rsplit(".", 1)[-1]
        for row in manifests().values()
        for route in row.get("routes", [])
    }
    assert sorted(defines_router - mounted - MOUNTED_DIRECTLY) == []
    assert sorted(MOUNTED_DIRECTLY - defines_router) == []
