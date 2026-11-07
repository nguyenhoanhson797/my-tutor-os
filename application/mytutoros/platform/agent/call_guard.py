"""Keeps a job's database transactions out of its model call.

A job's sessions carry the job's JobScope. A transaction the job holds while a model call
starts, or one it opens during the call, keeps its locks across the call, so the call is
refused. The only exception is a heartbeat session. It is exempt only while all three hold:
its Session.info value equals HEARTBEAT exactly, it was tagged as a heartbeat in this scope,
and its own first transaction has not ended. Sessions without a JobScope are not the job's,
and the rule does not apply to them.

The scope is per job attempt, not per thread. Any thread that uses the job's sessions
reports to the same scope.

Known limit: any code that imports `tag` can create a live heartbeat. Only the worker's
`pulse()` (tasks.py) passes heartbeat=True, and a test on that stays in the review checklist.
"""

import weakref

from sqlalchemy import event
from sqlalchemy.orm import Session

# Session.info key for the exemption. Only the run's heartbeat sets it, and only to HEARTBEAT.
MODEL_CALL_EXEMPT = "model_call_exempt"
HEARTBEAT = "heartbeat"
SCOPE_KEY = "job_scope"


class ModelCallTransactionError(RuntimeError):
    """A job transaction was open when a model call started, or began during one."""


class JobScope:
    """One job attempt's transaction bookkeeping."""

    def __init__(self):
        # Sessions of this job with an open root transaction.
        self.open_sessions = set()
        # Heartbeat sessions tagged in this scope whose first transaction has not ended.
        self.live_heartbeats = weakref.WeakSet()
        self.in_model_call = False

    def enter_model_call(self):
        if self.open_sessions:
            raise ModelCallTransactionError(
                "A job transaction was open when the model call started"
            )
        self.in_model_call = True

    def exit_model_call(self):
        self.in_model_call = False

    def exempt(self, session):
        return session.info.get(MODEL_CALL_EXEMPT) == HEARTBEAT and session in self.live_heartbeats


def tag(session, scope, heartbeat=False):
    """Attach a job scope to a session. heartbeat=True marks the one exempt session kind."""
    session.info[SCOPE_KEY] = scope
    if heartbeat:
        session.info[MODEL_CALL_EXEMPT] = HEARTBEAT
        scope.live_heartbeats.add(session)


@event.listens_for(Session, "after_begin")
def _job_transaction_begins(session, transaction, connection):
    scope = session.info.get(SCOPE_KEY)
    if scope is None or transaction.parent is not None:
        return
    if scope.in_model_call and not scope.exempt(session):
        raise ModelCallTransactionError("A job transaction began during a model call")
    scope.open_sessions.add(session)


@event.listens_for(Session, "after_transaction_end")
def _job_transaction_ends(session, transaction):
    scope = session.info.get(SCOPE_KEY)
    if scope is not None and transaction.parent is None:
        scope.open_sessions.discard(session)
        scope.live_heartbeats.discard(session)
