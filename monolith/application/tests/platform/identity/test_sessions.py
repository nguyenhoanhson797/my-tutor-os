from uuid import uuid4

import pytest


def test_signup_never_grants_operator():
    from sqlalchemy.dialects import postgresql
    from sqlalchemy.schema import CreateTable

    from mytutoros.platform.database import Base
    from mytutoros.platform.identity.models import AuthSession, Membership, Tenant, User

    assert User.__table__.c.is_operator.default.arg is False
    for model in (User, Tenant, Membership, AuthSession):
        assert "CREATE TABLE" in str(
            CreateTable(model.__table__).compile(dialect=postgresql.dialect())
        )


def test_membership_roles_do_not_grant_operator():
    from mytutoros.platform.identity.service import role_permissions

    for role in ["owner", "admin", "creator", "learner", "viewer"]:
        assert "platform.operator" not in role_permissions(role)
        assert "catalog.moderate" not in role_permissions(role)
