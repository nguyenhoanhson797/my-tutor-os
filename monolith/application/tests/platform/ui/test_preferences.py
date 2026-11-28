"""Account-scoped UI preferences: the service, the route and the migration.

The service tests run without a database (a stub session exposes the three
calls it makes). The route and migration tests need real PostgreSQL and skip
when no test URL is configured, like the rest of ``tests/platform``.
"""

from importlib import import_module
from types import SimpleNamespace
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
import pytest
import sqlalchemy as sa

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ui import preferences
from mytutoros.platform.ui.models import UiPreference

MEMBER = uuid4()
OTHER = uuid4()


class FakeSession:
    """One row per user, as the real primary key makes it."""

    def __init__(self):
        self.rows = {}
        self.added = []

    def get(self, model, key):  # noqa: ARG002
        return self.rows.get(key)

    def add(self, obj):
        self.added.append(obj)
        self.rows[obj.user_id] = obj

    def flush(self):
        pass


def actor(user_id=MEMBER):
    return SimpleNamespace(user_id=user_id)


def full_body():
    return {
        "theme": "night",
        "color_mode": "Dark",
        "language": "VI",
        "response_language": "zh-tw",
        "code_block_theme": "github",
        "code_block_show_line_numbers": False,
        "code_block_wrap_long_lines": True,
    }


def test_a_first_save_creates_one_row_and_a_later_save_keeps_untouched_fields():
    session = FakeSession()
    first = preferences.save(session, actor(), full_body())
    assert first["theme"] == "night"
    # Enum values are normalised, and only that.
    assert first["color_mode"] == "dark"
    assert first["language"] == "vi"
    assert first["response_language"] == "zh-tw"
    assert len(session.added) == 1

    second = preferences.save(session, actor(), {"color_mode": "light"})
    assert second["color_mode"] == "light"
    assert second["language"] == "vi"
    assert second["code_block_wrap_long_lines"] is True
    # The update reuses the row instead of inserting a second one.
    assert len(session.added) == 1


def test_a_null_clears_a_field_and_an_absent_field_is_unchanged():
    session = FakeSession()
    preferences.save(session, actor(), full_body())
    cleared = preferences.save(session, actor(), {"theme": None})
    assert cleared["theme"] is None
    assert cleared["language"] == "vi"


def test_the_same_account_reads_its_row_and_another_account_reads_nothing():
    session = FakeSession()
    preferences.save(session, actor(MEMBER), full_body())

    mine = preferences.read(session, actor(MEMBER))
    assert mine is not None and mine["theme"] == "night"
    assert preferences.read(session, actor(OTHER)) is None


def test_reading_before_any_save_is_null_not_a_default():
    assert preferences.read(FakeSession(), actor()) is None


@pytest.mark.parametrize(
    ("field", "value", "reason"),
    [
        ("language", "xx", "unknown"),
        ("response_language", "tlh", "unknown"),
        ("color_mode", "sepia", "unknown"),
        ("theme", "x" * 65, "too_long"),
        ("code_block_theme", "y" * 65, "too_long"),
        ("code_block_show_line_numbers", "yes", "invalid"),
    ],
)
def test_a_choice_the_page_cannot_render_is_a_field_error(field, value, reason):
    session = FakeSession()
    with pytest.raises(PlatformError) as refused:
        preferences.save(session, actor(), {field: value})
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"][field] == reason
    assert session.added == []


def test_an_unknown_field_is_refused_rather_than_stored():
    with pytest.raises(PlatformError) as refused:
        preferences.save(FakeSession(), actor(), {"font": "comic sans"})
    assert refused.value.details["fields"] == {"font": "unknown"}


def test_a_blank_text_value_clears_instead_of_storing_whitespace():
    session = FakeSession()
    saved = preferences.save(session, actor(), {"theme": "   "})
    assert saved["theme"] is None


# ─── HTTP: the route is the caller's own, with no admin gate ─────────────────


def test_preferences_need_a_session(learner_http):
    with TestClient(learner_http.app()) as client:
        assert client.get("/api/v1/ui/preferences").status_code == 401


def test_a_member_saves_and_reads_back_only_their_own_preferences(learner_http):
    app = learner_http.app()
    alice_email, bob_email = learner_http.email(), learner_http.email()
    with TestClient(app) as alice, TestClient(app) as bob:
        alice_headers = learner_http.account(alice, alice_email)
        bob_headers = learner_http.account(bob, bob_email)

        assert alice.get("/api/v1/ui/preferences", headers=alice_headers).json() == {
            "preferences": None
        }

        saved = alice.put("/api/v1/ui/preferences", json=full_body(), headers=alice_headers)
        assert saved.status_code == 200, saved.text
        body = saved.json()["preferences"]
        assert body["theme"] == "night"
        assert body["color_mode"] == "dark"
        assert body["language"] == "vi"
        assert body["code_block_wrap_long_lines"] is True

        # A second account in the same app never sees the first one's row.
        assert bob.get("/api/v1/ui/preferences", headers=bob_headers).json() == {
            "preferences": None
        }

        reread = alice.get("/api/v1/ui/preferences", headers=alice_headers).json()
        assert reread["preferences"]["theme"] == "night"


def test_the_route_reports_a_choice_it_cannot_render_as_a_field_error(learner_http):
    app = learner_http.app()
    with TestClient(app) as client:
        headers = learner_http.account(client, learner_http.email())
        refused = client.put("/api/v1/ui/preferences", json={"language": "xx"}, headers=headers)
        assert refused.status_code == 422, refused.text
        assert refused.json()["details"]["fields"]["language"] == "unknown"


# ─── Migration: the shape a deployment gets, not only the model ─────────────

TABLE = "platform_ui_preferences"


def test_the_migration_creates_the_model_shape_and_reverses(pg_session):
    connection = pg_session.connection()
    module = import_module("platform_migrations.versions.0032_ui_preferences")
    with Operations.context(MigrationContext.configure(connection)):
        module.upgrade()
        # A second run must be harmless, like every other migration.
        module.upgrade()

    inspector = sa.inspect(connection)
    assert inspector.has_table(TABLE)
    assert {column["name"] for column in inspector.get_columns(TABLE)} == {
        c.name for c in UiPreference.__table__.columns
    }
    assert inspector.get_pk_constraint(TABLE)["constrained_columns"] == ["user_id"]

    with Operations.context(MigrationContext.configure(connection)):
        module.downgrade()
    assert not sa.inspect(connection).has_table(TABLE)
