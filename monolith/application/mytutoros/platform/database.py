from contextlib import contextmanager
import time

from fastapi import Request
from sqlalchemy import MetaData, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from mytutoros.platform.config import ConfigError

# psycopg's own default is 130 s per connection attempt, which is far longer than a local
# request may block. Five seconds still absorbs a Postgres that is still starting.
DEFAULT_CONNECT_TIMEOUT_SECONDS = 5


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


def make_engine(url: str, *, connect_args=None, **kwargs):
    if make_url(url).get_backend_name() != "postgresql":
        raise ValueError("Product storage requires PostgreSQL")
    # psycopg waits 130 s for one connection attempt by default. A request that touches a
    # database which is restarting must fail in seconds, or each such request parks an anyio
    # worker thread for two minutes. Explicit connect_args still win.
    connect = {"connect_timeout": DEFAULT_CONNECT_TIMEOUT_SECONDS, **(connect_args or {})}
    return create_engine(url, pool_pre_ping=True, connect_args=connect, **kwargs)


@contextmanager
def session_scope(factory):
    with factory() as session, session.begin():
        yield session


def make_session_factory(engine):
    return sessionmaker(engine, expire_on_commit=False)


def require_database_ready(factory, *, attempts=3, delay_seconds=1.0):
    """Raise ConfigError unless PostgreSQL answers one SELECT 1.

    The profile report only proves a URL is configured. Without this, a start printed
    "Application startup complete" and served failing requests while Postgres was still
    coming up, so a start that looked successful could do nothing. Three short attempts
    absorb a Postgres that is a second away; an absent database fails the boot once, with
    one clear line, instead of a stream of failed requests.
    """
    last_error = None
    for _ in range(max(1, attempts)):
        try:
            with factory() as session:
                session.execute(text("SELECT 1"))
            return
        except SQLAlchemyError as error:
            last_error = error
            if delay_seconds:
                time.sleep(delay_seconds)
    raise ConfigError(
        "PLATFORM_DATABASE_URL is set but PostgreSQL does not answer; refusing to start"
    ) from last_error


def get_session(request: Request):
    with session_scope(request.app.state.session_factory) as session:
        session.info["platform_registry"] = request.app.state.registry
        session.info["platform_storage"] = request.app.state.storage
        session.info["platform_scanner"] = getattr(request.app.state, "scanner", None)
        session.info["deletion_ledger"] = request.app.state.operations.ledger
        session.info["platform_staged_objects"] = request.app.state.staged_objects
        yield session
