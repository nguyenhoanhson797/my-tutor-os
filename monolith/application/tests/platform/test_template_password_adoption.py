"""Real-PostgreSQL adoption test for the desktop template password helper (item 475).

Regression: the packaged measurement on main showed template adoption always failing on a
real server with ``syntax error at or near "$1"`` — ``ALTER ROLE ... PASSWORD`` rejects
server-side parameters, and the mocked desktop unit tests could not see it. This test runs
the shipped helper against the CI/service PostgreSQL (``PLATFORM_TEST_DATABASE_URL``, same
venue as ``pg_factory``): create a throwaway role, set its password through
``mtos_desktop.template_password.set_password``, then prove the new password logs in and
the old one does not. On the pre-fix helper the ALTER raises and this test fails.
"""

import os
from pathlib import Path
import sys
from uuid import uuid4

import psycopg
from psycopg import sql
import pytest

REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT / "desktop" / "python"))

from mtos_desktop.template_password import set_password  # noqa: E402


@pytest.fixture
def admin_url():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL") or os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit real PostgreSQL test URL required")
    return url.replace("postgresql+psycopg://", "postgresql://", 1)


def test_set_password_against_real_postgres(admin_url):
    role = f"mtos_adopt_{uuid4().hex[:12]}"
    old_password = "old-password"
    # The quote and $1 exercise literal rendering; a bound parameter would syntax-error.
    new_password = "adopt'pwd$1"
    with psycopg.connect(admin_url, autocommit=True, connect_timeout=10) as admin:
        admin.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                sql.Identifier(role), sql.Literal(old_password)
            )
        )
        try:
            set_password(admin_url, role, new_password)

            info = {
                key: value
                for key, value in psycopg.conninfo.conninfo_to_dict(admin_url).items()
                if value is not None
            }
            with psycopg.connect(
                psycopg.conninfo.make_conninfo(**{**info, "user": role, "password": new_password}),
                connect_timeout=10,
            ) as role_connection:
                assert role_connection.execute("SELECT 1").fetchone()[0] == 1

            with pytest.raises(psycopg.Error):
                psycopg.connect(
                    psycopg.conninfo.make_conninfo(
                        **{**info, "user": role, "password": old_password}
                    ),
                    connect_timeout=10,
                )
        finally:
            admin.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(role)))
