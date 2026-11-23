import argparse
from uuid import UUID

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import make_engine, make_session_factory, session_scope
from mytutoros.platform.identity.models import User


def bootstrap_operator(session, user_id):
    user = session.get(User, user_id)
    if user is None or user.disabled or user.deleted_at:
        raise ValueError("Active existing account required")
    user.is_operator = True
    session.flush()


def main():
    parser = argparse.ArgumentParser(description="Explicit local operator bootstrap")
    parser.add_argument("--user-id", type=UUID, required=True)
    args = parser.parse_args()
    factory = make_session_factory(make_engine(PlatformSettings().database_url))
    with session_scope(factory) as session:
        bootstrap_operator(session, args.user_id)


if __name__ == "__main__":
    main()
