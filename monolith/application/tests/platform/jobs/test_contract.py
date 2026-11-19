def test_job_and_event_idempotency_are_database_constraints():
    from sqlalchemy import UniqueConstraint

    from mytutoros.platform.events.models import OutboxEvent
    from mytutoros.platform.jobs.models import Job

    for model, fields in [
        (Job, {"tenant_id", "actor_id", "kind", "idempotency_key"}),
        (OutboxEvent, {"tenant_id", "actor_id", "event_type", "idempotency_key"}),
    ]:
        assert any(
            set(c.columns.keys()) == fields
            for c in model.__table__.constraints
            if isinstance(c, UniqueConstraint)
        )
