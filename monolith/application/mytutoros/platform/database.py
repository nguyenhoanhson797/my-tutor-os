from contextlib import contextmanager

from fastapi import Request
from sqlalchemy import MetaData, create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker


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


def make_engine(url: str, **kwargs):
    if make_url(url).get_backend_name() != "postgresql":
        raise ValueError("Product storage requires PostgreSQL")
    return create_engine(url, pool_pre_ping=True, **kwargs)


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
