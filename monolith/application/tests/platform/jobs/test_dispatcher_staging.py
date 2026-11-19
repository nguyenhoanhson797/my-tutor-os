from types import SimpleNamespace
from uuid import uuid4

from mytutoros.platform.jobs import dispatcher


class _Ledger:
    def require_ready(self):
        pass


def test_import_handler_gets_the_staged_objects_registry_configured_on_the_app(
    pg_factory, monkeypatch
):
    # create_app stores the registry on the session factory; the worker never passes it in.
    staged = object()
    pg_factory.configure(info={"platform_staged_objects": staged})
    seen = {}

    def handler(session, lease):
        seen["staged"] = session.info.get("platform_staged_objects")
        return {"id": "result"}

    lease = SimpleNamespace(job_id=uuid4(), kind="package.import")
    registry = SimpleNamespace(job_handlers={"package.import": SimpleNamespace(handler=handler)})
    monkeypatch.setattr(dispatcher, "claim_job", lambda session, scope: lease)
    monkeypatch.setattr(
        dispatcher,
        "complete_job",
        lambda session, lease, result: SimpleNamespace(state="succeeded"),
    )
    assert dispatcher.run_one(pg_factory, registry, None, deletion_ledger=_Ledger())
    assert seen["staged"] is staged
