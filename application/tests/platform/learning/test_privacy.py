from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning.service import check_owner, command_digest


def test_workspace_roles_never_bypass_private_learner_ownership():
    tenant, learner = uuid4(), uuid4()
    enrollment = SimpleNamespace(tenant_id=tenant, learner_id=learner)
    for actor in (
        ActorContext(uuid4(), tenant, uuid4(), frozenset({"owner", "admin"})),
        ActorContext(learner, uuid4(), uuid4()),
    ):
        with pytest.raises(PlatformError) as exc:
            check_owner(actor, enrollment)
        assert exc.value.code == "not_found"
    check_owner(ActorContext(learner, tenant, uuid4()), enrollment)


def test_command_digest_is_canonical_but_distinguishes_changed_submissions():
    assert command_digest({"a": 1, "b": 2}) == command_digest({"b": 2, "a": 1})
    assert command_digest({"response": {"value": True}}) != command_digest(
        {"response": {"value": False}}
    )
