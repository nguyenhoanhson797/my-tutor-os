from importlib import import_module
import os

from alembic import context

from mytutoros.platform.database import Base, make_engine

import_module("mytutoros.platform.models")
for domain in (
    "courses",
    "learning",
    "sharing",
    "organizations",
    "portability",
    "planner",
    "memory",
    "mastery",
    "agent",
    "catalog",
    "moderation",
    "operations",
):
    import_module(f"mytutoros.platform.{domain}.models")

config = context.config
url = os.environ["PLATFORM_DATABASE_URL"]
if context.is_offline_mode():
    context.configure(
        url=url,
        target_metadata=Base.metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    provided_connection = config.attributes.get("connection")

    def run_online(connection):
        context.configure(connection=connection, target_metadata=Base.metadata)
        with context.begin_transaction():
            context.run_migrations()

    if provided_connection is not None:
        run_online(provided_connection)
    else:
        with make_engine(url).connect() as connection:
            run_online(connection)
