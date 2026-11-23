from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import signup
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.operations.instruction import classify_instruction, guard_release
from mytutoros.platform.operations.models import InstructionDisposition


def test_pending_and_takedown_deny_retained_content_exception(pg_factory):
    with pg_factory() as session, session.begin():
        for model in [
            CourseDraft,
            CourseRelease,
            ReleaseAnswer,
            Enrollment,
            InstructionDisposition,
        ]:
            model.__table__.create(session.connection(), checkfirst=True)
        owner, source = signup(
            session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Owner"
        )
        learner, caller = signup(
            session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Learner"
        )
        stranger, _ = signup(
            session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Stranger"
        )
        draft = CourseDraft(
            tenant_id=source.id, owner_id=owner.id, title="Synthetic", content={"modules": []}
        )
        session.add(draft)
        session.flush()
        release = CourseRelease(
            course_id=draft.id,
            tenant_id=source.id,
            owner_id=owner.id,
            release_number=1,
            draft_revision=1,
            content_hash="0" * 64,
            snapshot={"modules": []},
        )
        session.add(release)
        session.flush()
        session.add_all(
            [
                Enrollment(
                    tenant_id=caller.id,
                    learner_id=learner.id,
                    course_id=draft.id,
                    release_id=release.id,
                ),
                InstructionDisposition(release_id=release.id, subject_id=owner.id),
            ]
        )
        owner.deleted_at = utcnow()
        owner.disabled = True
        session.flush()
        actor = ActorContext(learner.id, caller.id, uuid4(), frozenset({"learner"}))
        operator = ActorContext(
            stranger.id, caller.id, uuid4(), frozenset(), frozenset({"platform.operator"})
        )
        with pytest.raises(PlatformError):
            guard_release(session, actor, release)
        with pytest.raises(PlatformError):
            classify_instruction(session, actor, release.id, "retained_instruction")
        classify_instruction(session, operator, release.id, "retained_instruction")
        assert guard_release(session, actor, release)
        with pytest.raises(PlatformError):
            guard_release(session, operator, release)
        with pytest.raises(PlatformError):
            guard_release(session, actor, release, action="release.export")
        classify_instruction(session, operator, release.id, "takedown")
        with pytest.raises(PlatformError):
            guard_release(session, actor, release)
        with pytest.raises(PlatformError):
            classify_instruction(session, operator, release.id, "retained_instruction")
