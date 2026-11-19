from uuid import uuid4

import pytest

from mytutoros.platform.context import ActorContext
from mytutoros.platform.identity.service import signup
from mytutoros.platform.notifications.models import Notification


@pytest.fixture
def notifications_db(pg_session):
    session = pg_session
    Notification.__table__.create(session.connection())
    user, tenant = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Learner")
    other, other_tenant = signup(
        session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Other"
    )
    actor = ActorContext(user.id, tenant.id, uuid4())
    outsider = ActorContext(other.id, other_tenant.id, uuid4())
    yield session, actor, outsider
