from contextlib import contextmanager

from fastapi import Request
from sqlalchemy import MetaData, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

# Session-scoped memo keys for reads that must not be repeated inside one transaction.
ACTOR_CACHE = "actor_cache"
RELEASE_VIEW_CACHE = "release_view_cache"
RELEASE_GUARD_CACHE = "release_guard_cache"
_READ_CACHES = (ACTOR_CACHE, RELEASE_VIEW_CACHE, RELEASE_GUARD_CACHE)


def _drop_read_caches(session, *_args):
    """A memoized read is only valid until this session writes or its transaction ends."""
    for key in _READ_CACHES:
        session.info.pop(key, None)


for _event_name in ("before_flush", "after_commit", "after_rollback"):
    event.listen(Session, _event_name, _drop_read_caches)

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


def get_session(request: Request):
    with session_scope(request.app.state.session_factory) as session:
        session.info["platform_registry"] = request.app.state.registry
        session.info["platform_storage"] = request.app.state.storage
        session.info["platform_scanner"] = getattr(request.app.state, "scanner", None)
        session.info["deletion_ledger"] = request.app.state.operations.ledger
        session.info["platform_staged_objects"] = request.app.state.staged_objects
        yield session
