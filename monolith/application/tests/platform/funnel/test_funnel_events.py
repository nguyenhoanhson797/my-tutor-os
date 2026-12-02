"""The funnel contract: one vocabulary, one shape, no surprises in the table.

The names and the shape live in ``funnel.service.normalize_batch``, so the whole contract
is pinned without a database: a valid batch comes back as the columns it will carry, and
everything that would make the table unqueryable — unknown names, screens that are not
route paths, visit ids that are not opaque keys, props that smuggle in free text — is
refused with the whole batch.
"""

import uuid

import pytest

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.funnel import service
from mytutoros.platform.funnel.models import FunnelEvent


def _event(**overrides):
    event = {"event_type": "page_view", "screen": "/signup", "visit_id": "v-" + "a" * 12}
    event.update(overrides)
    return {key: value for key, value in event.items() if value is not ...}


class RecordingSession:
    def __init__(self):
        self.added = []
        self.flushed = 0

    def add_all(self, rows):
        self.added.extend(rows)

    def flush(self):
        self.flushed += 1


def test_a_valid_batch_comes_back_as_its_columns():
    fake = RecordingSession()
    accepted = service.append(
        fake,
        None,
        [_event(), _event(screen="/learn/today", props={"surface": "web"})],
    )
    assert accepted == 2 and fake.flushed == 1
    first, second = fake.added
    assert isinstance(first, FunnelEvent) and isinstance(second, FunnelEvent)
    assert first.user_id is None and second.user_id is None
    assert first.screen == "/signup" and second.screen == "/learn/today"
    assert first.event_type == "page_view"
    assert first.visit_id.startswith("v-")
    # occurred_at is a flush-time default, so a real row always carries it; the HTTP
    # integration test asserts it on rows that went through a real schema.
    assert first.props == {} and second.props == {"surface": "web"}


def test_the_user_id_is_stamped_when_the_request_has_a_session():
    fake = RecordingSession()
    user_id = uuid.uuid4()
    service.append(fake, user_id, [_event()])
    assert fake.added[0].user_id == user_id


def test_unknown_names_and_shapes_are_refused_as_a_whole_batch():
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(event_type="click")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(screen="signup")])  # not a route path
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(screen="/learn?step=2")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(screen="/learn#top")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(screen="/learn today")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(screen=f"/{'x' * 200}")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(visit_id="short")])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(visit_id="has space-" + "a" * 8)])
    with pytest.raises(PlatformError):
        service.normalize_batch([])  # an empty batch is not an event
    with pytest.raises(PlatformError):
        service.normalize_batch([_event() for _ in range(service.MAX_BATCH + 1)])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(), "page_view"])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(props={"nested": {"too": "deep"}})])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(props={"long": "x" * 201})])
    with pytest.raises(PlatformError):
        service.normalize_batch([_event(props={str(i): i for i in range(9)})])


def test_props_carry_scalars_only_and_are_size_capped():
    normalized = service.normalize_batch(
        [_event(props={"surface": "web", "count": 2, "ok": True, "nothing": None})]
    )
    assert normalized[0]["props"] == {"surface": "web", "count": 2, "ok": True, "nothing": None}
    assert normalized[0]["visit_id"] == "v-" + "a" * 12


def test_the_vocabulary_is_the_one_the_check_constraint_pins():
    assert service.FUNNEL_EVENT_TYPES == ("page_view",)
    # Found by what it says, not by its name: the metadata naming convention and the
    # migration disagree about the final name, exactly like the agent event log (0029).
    check = next(
        constraint
        for constraint in FunnelEvent.__table_args__
        if "page_view" in str(constraint.sqltext)
    )
    assert str(check.sqltext) == "event_type IN ('page_view')"
