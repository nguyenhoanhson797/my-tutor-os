from fastapi import Depends

from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User


def require_verified(session, actor):
    user = session.get(User, actor.user_id, populate_existing=True)
    if user is None or not user.email_verified:
        raise PlatformError(
            "email_not_verified", "Verify your email before continuing", status_code=403
        )
    return actor


def require_verified_actor(actor=Depends(require_actor), session=Depends(get_session)):
    return require_verified(session, actor)
