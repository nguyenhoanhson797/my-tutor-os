"""Unit tests for the settings service, catalog, usage summary and network guard.

These run without a database and without a network: sessions are stubs that expose only the four
calls the service makes (``scalars``, ``scalar``, ``add``, ``flush``) and DNS is injected. The
routes themselves need a database and are marked unverified in the PR until one runs.
"""

import base64
from datetime import UTC, datetime
import json
import socket
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import keyvault, network_guard, provider_catalog, settings_service
from mytutoros.platform.agent.settings_service import (
    Actor,
    delete_key,
    permissions_for,
    require_global_admin,
    require_scope,
    save_key,
    settings_view,
)
from mytutoros.platform.agent.usage_service import summarise, usage_view, validate_timezone
from mytutoros.platform.errors import PlatformError

SENTINEL = "sk-live-4d9a1c7e55f2b8a6"
KEK = bytes([3]) * 32
ENV = {"PLATFORM_AGENT_KEY_ENCRYPTION_KEY": base64.urlsafe_b64encode(KEK).decode()}
TENANT = uuid4()
MEMBER = uuid4()
OTHER_USER = uuid4()


class FakeScalars:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return list(self._rows)


class FakeSession:
    """The smallest session the service needs; nothing is persisted.

    ``scalars_sequence`` is one list per ``scalars`` call, because a settings read loads model
    rows and then policy rows in the same request.
    """

    def __init__(self, *, scalars_rows=None, scalars_sequence=None, scalar_rows=None):
        if scalars_sequence is not None:
            self._sequence = [list(rows) for rows in scalars_sequence]
        else:
            self._sequence = [list(scalars_rows or [])]
        self._scalar_rows = list(scalar_rows or [])
        self.added = []
        self.flushed = 0

    def scalars(self, statement):  # noqa: ARG002
        rows = self._sequence.pop(0) if len(self._sequence) > 1 else self._sequence[0]
        return FakeScalars(rows)

    def scalar(self, statement):  # noqa: ARG002
        return self._scalar_rows.pop(0) if self._scalar_rows else None

    def add(self, obj):
        self.added.append(obj)

    def flush(self):
        self.flushed += 1

    def execute(self, statement):  # noqa: ARG002
        # The members roster is the one read that goes through ``execute``; unit tests do not
        # seed it, so the roster is empty.
        return FakeExecute()


class FakeExecute:
    def all(self):
        return []

    def scalar_one_or_none(self):
        # No prefs row exists in unit tests: every engine reads as default-enabled.
        return None


def member(role="learner", permissions=frozenset()):
    return Actor(MEMBER, TENANT, frozenset({role}), frozenset(permissions))


def operator():
    return Actor(
        MEMBER, TENANT, frozenset({"learner"}), frozenset({"platform.operator", "catalog.moderate"})
    )


# --- permissions -------------------------------------------------------------------------


def test_permissions_separate_the_tenant_admin_from_the_platform_admin():
    assert permissions_for(member()) == {
        "can_edit_settings": False,
        "can_write_workspace_key": False,
        "can_edit_global": False,
        "can_edit_workspace_caps": False,
        "can_edit_member_caps": False,
        "can_edit_own_caps": True,
    }
    tenant_admin = permissions_for(member("admin"))
    assert tenant_admin["can_edit_settings"] and tenant_admin["can_write_workspace_key"]
    assert tenant_admin["can_edit_global"] is False
    assert tenant_admin["can_edit_workspace_caps"] and tenant_admin["can_edit_member_caps"]
    assert permissions_for(operator())["can_edit_global"] is True


def test_a_platform_admin_may_edit_tenant_settings_even_without_a_tenant_role():
    assert permissions_for(operator())["can_edit_settings"] is True


def test_global_limits_are_refused_to_a_tenant_admin():
    with pytest.raises(PlatformError) as refused:
        require_global_admin(member("owner"))
    assert refused.value.code == "forbidden"


def test_a_workspace_key_needs_an_admin_but_a_personal_key_does_not():
    require_scope(member(), "user")
    with pytest.raises(PlatformError):
        require_scope(member(), "workspace")
    require_scope(member("admin"), "workspace")
    with pytest.raises(PlatformError):
        require_scope(member(), "global")


# --- settings view -----------------------------------------------------------------------


def _model_row(**overrides):
    values = {
        "id": uuid4(),
        "user_id": MEMBER,
        "scope": "user",
        "provider": "openai",
        "model": "gpt-4o-mini",
        "base_url": None,
        "key_ciphertext": "v1.ciphertext",
        "key_last4": "b8a6",
        "key_updated_at": datetime(2026, 11, 23, 10, tzinfo=UTC),
        "tutor_backend_kind": None,
        "tutor_backend_id": None,
        "tutor_backend_model": None,
        "tutor_backend_profile_id": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_settings_view_reports_metadata_and_never_a_key():
    session = FakeSession(scalars_sequence=[[_model_row()], []], scalar_rows=[None, None])
    body = settings_view(session, member(), environ=ENV)
    serialised = json.dumps(body)
    assert SENTINEL not in serialised
    assert body["key_source"] == "user"
    assert body["key_last4"] == "b8a6"
    assert body["provider"] == "openai"
    assert body["configured"] is True
    assert body["agent_enabled"] is False
    assert body["prices"]["source"] == "unset"
    assert body["permissions"]["can_edit_settings"] is False
    assert body["key_updated_at"] == "2026-11-23T10:00:00Z"


def test_settings_view_separates_the_workspace_override_from_the_resolved_url():
    workspace = _model_row(user_id=None, scope="workspace", base_url="https://workspace.example/v1")
    session = FakeSession(scalars_sequence=[[workspace], []], scalar_rows=[None, None])
    body = settings_view(session, member(), environ={})
    assert body["base_url"] == "https://workspace.example/v1"
    assert body["base_url_override"] == "https://workspace.example/v1"
    assert body["base_url_source"] == "workspace"


def test_settings_view_names_the_user_layer_when_a_personal_endpoint_wins():
    user = _model_row(base_url="https://user.example/v1")
    workspace = _model_row(user_id=None, scope="workspace", base_url="https://workspace.example/v1")
    session = FakeSession(scalars_sequence=[[user, workspace], []], scalar_rows=[None, None])
    body = settings_view(session, member(), environ={})
    assert body["base_url"] == "https://user.example/v1"
    assert body["base_url_source"] == "user"
    # The form edits the row the save writes (the personal one here), so its override is that URL.
    assert body["base_url_override"] == "https://user.example/v1"


def test_settings_view_reports_an_environment_endpoint_as_inherited():
    session = FakeSession(scalars_sequence=[[], []], scalar_rows=[None, None])
    body = settings_view(
        session, member(), environ={"PLATFORM_LLM_BASE_URL": "https://env.example/v1"}
    )
    assert body["base_url"] == "https://env.example/v1"
    assert body["base_url_override"] is None
    assert body["base_url_source"] == "env"


def test_settings_view_without_a_key_is_unconfigured():
    session = FakeSession(scalars_sequence=[[], []], scalar_rows=[None])
    body = settings_view(session, member(), environ={})
    assert body["configured"] is False
    assert body["key_source"] == "none"
    assert body["key_last4"] is None


def test_limits_fall_back_to_the_environment_and_keep_sources_visible():
    session = FakeSession(scalars_rows=[], scalar_rows=[])
    limits = settings_service.limits_view(
        session,
        tenant_id=TENANT,
        user_id=MEMBER,
        settings=SimpleNamespace(agent_daily_usd=1.0, agent_daily_tokens=400000),
        environ={},
    )
    assert limits["global"] == {"daily_usd": 15.0, "monthly_usd": 200.0, "source": "env"}
    assert limits["tenant"]["source"] == "unset"
    assert limits["user"] == {"daily_usd": 1.0, "daily_tokens": 400000, "source": "default"}
    # The read-only size line: resolved chat-kind values, no saved rows involved.
    model_limits = limits["model_limits"]
    for name in settings_service.MODEL_LIMIT_FIELDS:
        assert isinstance(model_limits[name], int) and model_limits[name] > 0
        assert model_limits["sources"][name] == "default"


def test_a_saved_global_row_replaces_the_environment_default():
    row = SimpleNamespace(
        scope="global",
        tenant_id=None,
        user_id=None,
        daily_usd=5,
        monthly_usd=50,
        daily_tokens=None,
        allow_platform_key=True,
    )
    session = FakeSession(scalars_rows=[row], scalar_rows=[])
    limits = settings_service.limits_view(
        session,
        tenant_id=TENANT,
        user_id=MEMBER,
        settings=SimpleNamespace(agent_daily_usd=1.0, agent_daily_tokens=400000),
        environ={},
    )
    assert limits["global"]["daily_usd"] == 5.0
    assert limits["global"]["source"] == "global"


# --- key writes --------------------------------------------------------------------------


def test_saving_a_key_returns_metadata_only_and_stores_ciphertext():
    session = FakeSession(scalars_rows=[], scalar_rows=[None])
    body = {"scope": "user", "provider": "openai", "api_key": SENTINEL}
    result = save_key(session, member(), body, environ=ENV)
    assert set(result) == {"provider", "scope", "last4", "updated_at"}
    assert result["last4"] == "b8a6"
    assert SENTINEL not in json.dumps(result)
    stored = session.added[0]
    assert stored.key_ciphertext and stored.key_ciphertext.startswith("v1.")
    assert SENTINEL not in stored.key_ciphertext
    assert decode(session) == SENTINEL
    audit = session.added[1]
    assert audit.action == "key_saved"
    assert "api_key" in audit.changed_fields
    assert SENTINEL not in json.dumps(audit.changed_fields)


def test_re_saving_the_same_key_is_idempotent_and_writes_no_audit_row():
    existing = _model_row()
    existing.key_ciphertext = keyvault.seal(
        KEK, SENTINEL, aad=keyvault.generation(TENANT, MEMBER, "openai")
    )
    session = FakeSession(scalar_rows=[existing])
    result = save_key(
        session,
        member(),
        {"scope": "user", "provider": "openai", "api_key": SENTINEL},
        environ=ENV,
    )
    assert result["last4"] == "b8a6"
    assert session.added == []


def test_rotating_a_key_is_audited_as_a_rotation():
    existing = _model_row()
    existing.key_ciphertext = keyvault.seal(
        KEK, "sk-old-key-1111", aad=keyvault.generation(TENANT, MEMBER, "openai")
    )
    session = FakeSession(scalar_rows=[existing])
    result = save_key(
        session,
        member(),
        {"scope": "user", "provider": "openai", "api_key": SENTINEL},
        environ=ENV,
    )
    assert result["last4"] == "b8a6"
    assert session.added[0].action == "key_rotated"


def test_a_workspace_key_is_refused_to_a_plain_member():
    session = FakeSession(scalars_rows=[])
    with pytest.raises(PlatformError) as refused:
        save_key(
            session,
            member(),
            {"scope": "workspace", "provider": "openai", "api_key": SENTINEL},
            environ=ENV,
        )
    assert refused.value.code == "forbidden"
    assert session.added == []


def test_an_empty_or_short_key_is_a_field_error():
    session = FakeSession(scalars_rows=[])
    for value, reason in (("   ", "required"), ("abc", "too_short")):
        with pytest.raises(PlatformError) as refused:
            save_key(
                session,
                member(),
                {"scope": "user", "provider": "openai", "api_key": value},
                environ=ENV,
            )
        assert refused.value.details["fields"]["api_key"] == reason
        assert refused.value.code == "validation_error"


def test_deleting_a_missing_key_is_idempotent():
    session = FakeSession(scalars_rows=[])
    assert delete_key(session, member(), "user") is None
    assert session.added == []


def test_deleting_a_key_keeps_the_row_and_writes_one_audit_row():
    existing = _model_row()
    session = FakeSession(scalar_rows=[existing])
    delete_key(session, member(), "user")
    assert existing.key_ciphertext is None and existing.key_last4 is None
    assert session.added[0].action == "key_deleted"


def test_saving_settings_is_refused_to_a_plain_member():
    session = FakeSession(scalars_rows=[])
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session, member(), {"provider": "openai", "model": "gpt-4o-mini"}, environ=ENV
        )
    assert refused.value.code == "forbidden"
    assert session.added == []


def test_global_limits_are_refused_on_the_tenant_route():
    session = FakeSession(scalars_rows=[])
    body = {
        "provider": "openai",
        "model": "gpt-4o-mini",
        "limits": {"global": {"daily_usd": 5}},
    }
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(session, member("admin"), body, environ=ENV)
    assert refused.value.details["fields"]["limits.global"] == "separate_route"


def test_the_platform_key_flag_is_refused_on_the_tenant_route():
    session = FakeSession(scalars_rows=[])
    body = {"provider": "openai", "model": "gpt-4o-mini", "allow_platform_key": True}
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(session, member("owner"), body, environ=ENV)
    assert refused.value.details["fields"]["allow_platform_key"] == "separate_route"


def test_global_limits_need_a_platform_admin():
    session = FakeSession(scalars_rows=[])
    with pytest.raises(PlatformError) as refused:
        settings_service.save_global_limits(session, member("owner"), {"daily_usd": 5}, environ=ENV)
    assert refused.value.code == "forbidden"
    assert session.added == []


def test_global_limits_reject_zero_until_the_rows_are_enforced():
    # "0 = no ceiling" exists only in the contract today; the config refuses it and enforcement
    # does not read the table, so accepting it would document a state with no effect.
    session = FakeSession(scalar_rows=[None])
    with pytest.raises(PlatformError) as refused:
        settings_service.save_global_limits(session, operator(), {"daily_usd": 0}, environ=ENV)
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"]["limits.global.daily_usd"] == "must_be_positive"


@pytest.mark.parametrize("name", ["daily_usd", "monthly_usd", "daily_tokens"])
def test_tenant_limits_reject_zero_as_well(name):
    # The tenant route must not accept a value the global route and the screen both refuse.
    # null already means "inherit", so 0 is a distinct value that caps everything at zero.
    session = FakeSession(scalars_rows=[])
    body = {"provider": "openai", "model": "gpt-4o-mini", "limits": {"tenant": {name: 0}}}
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(session, member("admin"), body, environ=ENV)
    assert refused.value.code == "validation_error"
    field = refused.value.details["fields"][f"limits.tenant.{name}"]
    assert field == "must_be_positive"


def test_a_tokens_only_save_audits_as_limits_saved():
    # This used to raise ValueError in _audit: limits.tenant.daily_tokens was missing from
    # CHANGED_FIELDS, so the vocabulary guard turned a valid save into a 500.
    workspace_row = _model_row(user_id=None, scope="workspace", provider="openai", model="gpt-4o")
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    settings_service.save_settings(
        session,
        member("admin"),
        {"provider": "openai", "model": "gpt-4o", "limits": {"tenant": {"daily_tokens": 5000}}},
        settings=SimpleNamespace(agent_enabled=False, agent_daily_usd=1.0, agent_daily_tokens=1),
        environ=ENV,
    )
    audit = [row for row in session.added if isinstance(row, settings_service.AgentSettingsAudit)]
    assert len(audit) == 1
    assert audit[0].action == "limits_saved"
    assert audit[0].changed_fields == ["limits.tenant.daily_tokens"]


@pytest.mark.parametrize("name", ["daily_usd", "monthly_usd"])
def test_a_negative_global_limit_answers_with_the_field_not_a_bare_422(name):
    # The schema deliberately carries no gt=0 constraint so this reaches the service: a client
    # needs details.fields to mark the input, not a generic Pydantic failure.
    session = FakeSession(scalar_rows=[None])
    with pytest.raises(PlatformError) as refused:
        settings_service.save_global_limits(session, operator(), {name: -1}, environ=ENV)
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"][f"limits.global.{name}"] == "must_be_positive"


def test_the_audit_vocabulary_refuses_an_invented_field_name():
    session = FakeSession(scalars_rows=[])
    with pytest.raises(ValueError, match="outside the vocabulary"):
        settings_service._audit(
            session,
            member("admin"),
            action="settings_saved",
            scope="workspace",
            changed=["password"],
        )
    assert session.added == []


def test_the_audit_vocabulary_accepts_the_profile_enable_switch():
    """A profile's enable switch is an audited change: the guard admits it, and still refuses an invention."""
    session = FakeSession(scalars_rows=[])
    settings_service._audit(
        session,
        member("admin"),
        action="settings_saved",
        scope="user",
        changed=["provider_profile.enabled"],
    )
    with pytest.raises(ValueError, match="outside the vocabulary"):
        settings_service._audit(
            session,
            member("admin"),
            action="settings_saved",
            scope="user",
            changed=["provider_profile.switched"],
        )
    assert len(session.added) == 1
    assert session.added[0].changed_fields == ["provider_profile.enabled"]


def test_the_audit_vocabulary_accepts_the_profile_model_picker_switches():
    """A model save that pins or hides a model is an audited change: the guard admits both names."""
    session = FakeSession(scalars_rows=[])
    settings_service._audit(
        session,
        member("admin"),
        action="settings_saved",
        scope="user",
        changed=["provider_profile.models.favourite", "provider_profile.models.hidden"],
    )
    with pytest.raises(ValueError, match="outside the vocabulary"):
        settings_service._audit(
            session,
            member("admin"),
            action="settings_saved",
            scope="user",
            changed=["provider_profile.models.pinned"],
        )
    assert len(session.added) == 1
    assert session.added[0].changed_fields == [
        "provider_profile.models.favourite",
        "provider_profile.models.hidden",
    ]


def test_a_workspace_with_audit_history_refuses_a_hard_delete():
    # No cascade means an FK violation; a user-reachable path must answer a sentence, not a 500.
    with pytest.raises(PlatformError) as refused:
        settings_service.ensure_tenant_can_be_removed(FakeSession(scalar_rows=[3]), TENANT)
    assert refused.value.code == "conflict"
    assert refused.value.details["reason"] == "audit_history"
    assert "not deleted by this route" in refused.value.message
    assert "Contact the platform operator" in refused.value.message
    settings_service.ensure_tenant_can_be_removed(FakeSession(scalar_rows=[0]), TENANT)


def _settings_namespace(**overrides):
    values = {
        "agent_enabled": False,
        "agent_daily_usd": 1.0,
        "agent_daily_tokens": 1,
        "llm_base_url": None,
        "agent_backends_enabled": False,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_a_caps_only_save_leaves_the_model_pair_and_base_url_alone():
    workspace_row = _model_row(user_id=None, scope="workspace")
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"limits": {"tenant": {"daily_usd": 2.0}}},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert body["provider"] == "openai"
    assert body["model"] == "gpt-4o-mini"
    assert workspace_row.provider == "openai"
    assert workspace_row.model == "gpt-4o-mini"
    assert workspace_row.base_url is None
    audit = [row for row in session.added if isinstance(row, settings_service.AgentSettingsAudit)]
    assert audit and audit[-1].action == "limits_saved"


def test_an_echoed_base_url_is_not_revalidated(monkeypatch):
    calls = []
    monkeypatch.setattr(
        settings_service, "validate_base_url", lambda value: calls.append(value) or value
    )
    environ = {**ENV, "PLATFORM_LLM_BASE_URL": "http://127.0.0.1:11434/v1/"}
    workspace_row = _model_row(user_id=None, scope="workspace", base_url=None)
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    settings_service.save_settings(
        session,
        member("admin"),
        {"base_url": "http://127.0.0.1:11434/v1"},
        settings=_settings_namespace(),
        environ=environ,
    )
    assert calls == []
    # The echoed environment value is not written as an override.
    assert workspace_row.base_url is None


def test_a_base_url_the_caller_changes_is_validated(monkeypatch):
    calls = []
    monkeypatch.setattr(
        settings_service, "validate_base_url", lambda value: calls.append(value) or value
    )
    workspace_row = _model_row(user_id=None, scope="workspace", base_url="https://old.example/v1")
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    settings_service.save_settings(
        session,
        member("admin"),
        {"base_url": "https://new.example/v1"},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert calls == ["https://new.example/v1"]
    assert workspace_row.base_url == "https://new.example/v1"


def test_null_clears_a_base_url_without_validating_it(monkeypatch):
    calls = []
    monkeypatch.setattr(
        settings_service, "validate_base_url", lambda value: calls.append(value) or value
    )
    workspace_row = _model_row(user_id=None, scope="workspace", base_url="https://old.example/v1")
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    settings_service.save_settings(
        session,
        member("admin"),
        {"base_url": None},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert calls == []
    assert workspace_row.base_url is None


def test_null_cannot_clear_the_provider_or_model():
    for field in ("provider", "model"):
        session = FakeSession(scalars_rows=[])
        with pytest.raises(PlatformError) as refused:
            settings_service.save_settings(session, member("admin"), {field: None}, environ=ENV)
        assert refused.value.code == "validation_error"
        assert refused.value.details["fields"][field] == "required"


def test_the_settings_input_accepts_an_empty_partial_body():
    from mytutoros.platform.agent.settings_router import SettingsInput

    assert SettingsInput().model_dump(exclude_unset=True) == {}
    with pytest.raises(ValueError):
        SettingsInput(provider="")


def test_tenant_limits_read_model_includes_daily_tokens():
    row = SimpleNamespace(
        scope="tenant",
        tenant_id=TENANT,
        user_id=None,
        daily_usd=None,
        monthly_usd=None,
        daily_tokens=5000,
        allow_platform_key=False,
    )
    session = FakeSession(scalars_rows=[row])
    limits = settings_service.limits_view(
        session,
        tenant_id=TENANT,
        user_id=MEMBER,
        settings=_settings_namespace(),
        environ={},
    )
    assert limits["tenant"]["daily_tokens"] == 5000
    assert limits["tenant"]["daily_usd"] is None
    assert limits["tenant"]["source"] == "tenant"


def test_changing_the_workspace_provider_re_seals_the_workspace_key():
    workspace_row = _model_row(
        user_id=None,
        scope="workspace",
        provider="openai",
        key_ciphertext=keyvault.seal(
            KEK, SENTINEL, aad=keyvault.generation(TENANT, TENANT, "openai")
        ),
    )
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"provider": "anthropic", "model": "claude-sonnet-4"},
        settings=SimpleNamespace(agent_enabled=False, agent_daily_usd=1.0, agent_daily_tokens=1),
        environ=ENV,
    )
    assert body["provider"] == "anthropic"
    assert (
        keyvault.open_sealed(
            KEK,
            workspace_row.key_ciphertext,
            aad=keyvault.generation(TENANT, TENANT, "anthropic"),
        )
        == SENTINEL
    )


def test_a_model_change_with_a_personal_row_updates_that_row_not_the_workspace(monkeypatch):
    monkeypatch.setattr(settings_service, "validate_base_url", lambda value: value)
    user_row = _model_row(provider="openai", model="gpt-4o-mini")
    workspace_row = _model_row(
        user_id=None, scope="workspace", provider="openai", model="gpt-4o-mini"
    )
    session = FakeSession(
        scalars_sequence=[[user_row, workspace_row], [user_row, workspace_row], []],
        scalar_rows=[None, None],
    )
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"provider": "openai", "model": "gpt-5", "base_url": "https://new.example/v1"},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert user_row.model == "gpt-5"
    assert user_row.base_url == "https://new.example/v1"
    assert workspace_row.model == "gpt-4o-mini"
    assert workspace_row.base_url is None
    # The response is what the next read sees, so the form cannot snap back.
    assert body["model"] == "gpt-5"
    assert body["base_url"] == "https://new.example/v1"
    # Key columns are never written by this route.
    assert user_row.key_ciphertext == "v1.ciphertext"
    assert user_row.key_last4 == "b8a6"
    audit = [row for row in session.added if isinstance(row, settings_service.AgentSettingsAudit)]
    assert audit[-1].scope == "user"


def test_changing_the_provider_re_seals_the_personal_key():
    user_row = _model_row(
        provider="openai",
        key_ciphertext=keyvault.seal(
            KEK, SENTINEL, aad=keyvault.generation(TENANT, MEMBER, "openai")
        ),
    )
    session = FakeSession(scalars_sequence=[[user_row], [user_row], []], scalar_rows=[None, None])
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"provider": "anthropic", "model": "claude-sonnet-4"},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert body["provider"] == "anthropic"
    assert (
        keyvault.open_sealed(
            KEK,
            user_row.key_ciphertext,
            aad=keyvault.generation(TENANT, MEMBER, "anthropic"),
        )
        == SENTINEL
    )


def test_a_workspace_save_still_targets_the_workspace_row_without_a_personal_row():
    workspace_row = _model_row(
        user_id=None, scope="workspace", provider="openai", model="gpt-4o-mini"
    )
    session = FakeSession(
        scalars_sequence=[[workspace_row], [workspace_row], []], scalar_rows=[None, None]
    )
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"provider": "anthropic", "model": "claude-sonnet-4"},
        settings=_settings_namespace(),
        environ=ENV,
    )
    assert workspace_row.model == "claude-sonnet-4"
    assert body["model"] == "claude-sonnet-4"


def decode(session):
    row = session.added[0]
    return keyvault.open_sealed(
        KEK,
        row.key_ciphertext,
        aad=keyvault.generation(TENANT, MEMBER, row.provider),
    )


# --- usage -------------------------------------------------------------------------------


def _task(cost, tokens, when, billing="platform"):
    return SimpleNamespace(
        usage={"total_cost_usd": cost, "total_tokens": tokens, "billing": billing},
        created_at=when,
    )


def test_summary_splits_platform_and_byok_spend():
    rows = [_task(0.10, 1000, None), _task(0.05, 500, None, billing="byok")]
    totals, by_billing = summarise(rows)
    assert totals == {"usd": 0.15, "tokens": 1500, "turns": 2}
    assert by_billing == {"platform": 0.10, "byok": 0.05}


def test_usage_view_windows_the_day_and_the_month():
    now = datetime(2026, 11, 23, 12, tzinfo=UTC)
    month_row = _task(0.20, 2000, datetime(2026, 11, 2, 9, tzinfo=UTC))
    day_row = _task(0.30, 3000, datetime(2026, 11, 23, 8, tzinfo=UTC))
    session = FakeSession(scalars_sequence=[[month_row, day_row], []])
    body = usage_view(
        session,
        member(),
        tz="Asia/Ho_Chi_Minh",
        now=now,
        settings=SimpleNamespace(agent_daily_usd=1.0, agent_daily_tokens=400000),
        environ={},
    )
    assert body["timezone"] == "Asia/Ho_Chi_Minh"
    assert body["today"] == {"usd": 0.3, "tokens": 3000, "turns": 1}
    assert body["month"] == {"usd": 0.5, "tokens": 5000, "turns": 2}
    assert body["caps"]["global_daily_usd"] == 15.0


def test_an_unknown_timezone_is_a_field_error():
    with pytest.raises(PlatformError) as refused:
        validate_timezone("Mars/Olympus")
    assert refused.value.details["fields"]["tz"] == "unknown"
    assert validate_timezone(None) == "UTC"


# --- network guard -----------------------------------------------------------------------


def resolver_for(*addresses):
    return lambda host: [(2, 1, 6, "", (address, 443)) for address in addresses]


def test_a_public_https_url_is_accepted():
    url = "https://api.openai.com/v1"
    assert network_guard.check_url(url, resolver=resolver_for("104.18.7.192")) == url


@pytest.mark.parametrize(
    "url",
    [
        "http://api.example.com/v1",
        "https://user:pass@api.example.com/v1",
        "https://api.example.com/v1?x=1",
        "https://api.example.com/v1#frag",
        "https://169.254.169.254/latest/meta-data",
        "https://[::1]/v1",
        "https://metadata.google.internal/v1",
        "ftp://api.example.com/v1",
    ],
)
def test_unsafe_urls_are_refused(url):
    with pytest.raises(network_guard.UnsafeUrl):
        network_guard.check_url(url, resolver=resolver_for("104.18.7.192"))


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254"],
)
def test_private_addresses_are_refused_even_under_a_public_name(address):
    with pytest.raises(network_guard.UnsafeUrl) as refused:
        network_guard.check_url("https://api.example.com/v1", resolver=resolver_for(address))
    assert refused.value.reason == "private_address"


def test_an_ipv4_address_mapped_into_ipv6_is_still_private():
    with pytest.raises(network_guard.UnsafeUrl):
        network_guard.check_url(
            "https://api.example.com/v1", resolver=resolver_for("::ffff:127.0.0.1")
        )


def test_an_unresolvable_name_is_refused_not_waved_through():
    def broken(host):
        raise OSError("no such host")

    with pytest.raises(network_guard.UnsafeUrl) as refused:
        network_guard.check_url("https://api.example.com/v1", resolver=broken)
    assert refused.value.reason == "unresolvable"


def test_the_default_resolver_calls_getaddrinfo_with_a_port(monkeypatch):
    def fake_getaddrinfo(host, port, *args, **kwargs):
        return [(2, 1, 6, "", ("104.18.7.192", 0))]

    monkeypatch.setattr(network_guard.socket, "getaddrinfo", fake_getaddrinfo)
    url = "https://api.example.com/v1"
    assert network_guard.check_url(url) == url


def test_the_default_resolver_refuses_a_private_answer(monkeypatch):
    monkeypatch.setattr(
        network_guard.socket,
        "getaddrinfo",
        lambda host, port, *a, **k: [(2, 1, 6, "", ("127.0.0.1", 0))],
    )
    with pytest.raises(network_guard.UnsafeUrl) as refused:
        network_guard.check_url("https://api.example.com/v1")
    assert refused.value.reason == "private_address"


def test_the_default_resolver_refuses_an_unresolvable_name(monkeypatch):
    def failing(host, port, *args, **kwargs):
        raise socket.gaierror("no such host")

    monkeypatch.setattr(network_guard.socket, "getaddrinfo", failing)
    with pytest.raises(network_guard.UnsafeUrl) as refused:
        network_guard.check_url("https://api.example.com/v1")
    assert refused.value.reason == "unresolvable"


def test_the_route_helper_maps_a_refusal_to_a_field_error():
    with pytest.raises(PlatformError) as refused:
        network_guard.validate_base_url(
            "http://api.example.com", resolver=resolver_for("104.18.7.192")
        )
    assert refused.value.details["fields"]["base_url"] == "invalid"
    assert refused.value.code == "validation_error"


# --- provider catalog --------------------------------------------------------------------


def test_catalog_lists_curated_providers_and_models():
    listing = provider_catalog.listing({})
    ids = [entry["id"] for entry in listing]
    assert "openai" in ids and "anthropic" in ids
    openai = next(entry for entry in listing if entry["id"] == "openai")
    assert "gpt-4o-mini" in openai["models"]
    # The screen shows this as the placeholder, so the catalog is the only copy of it.
    assert openai["default_base_url"] == "https://api.openai.com/v1"
    assert provider_catalog.known_provider("OpenAI", {})
    assert not provider_catalog.known_provider("not-a-provider", {})


def test_the_environment_can_narrow_the_provider_list():
    listing = provider_catalog.listing({"PLATFORM_LLM_PROVIDERS": "anthropic, unknown"})
    assert [entry["id"] for entry in listing] == ["anthropic"]
    assert provider_catalog.default_base_url("anthropic").startswith("https://")
    assert provider_catalog.default_base_url("openai-compatible") is None


def test_an_unknown_provider_is_a_field_error():
    session = FakeSession(scalars_rows=[])
    with pytest.raises(PlatformError) as refused:
        save_key(
            session,
            member(),
            {"scope": "user", "provider": "mystery", "api_key": SENTINEL},
            environ=ENV,
        )
    assert refused.value.details["fields"]["provider"] == "unknown_provider"


# --- tutor backend (own-account backends, 0.0.8 slice 2a) ---------------------------------


def _health(backend_id="claude", **overrides):
    """One probed backend as the save-time detection would report it."""
    from mytutoros.services.subagent.backend_probe import BackendHealth

    values = {
        "id": backend_id,
        "label": "Claude Code",
        "installed": True,
        "signed_in": True,
        "policy": "conditions",
        "available": True,
        "models": [],
    }
    values.update(overrides)
    return BackendHealth(**values)


def _probe(*healths):
    return lambda: list(healths)


def _save_session(workspace_row=None):
    """A session for a save that ends with the view: two load_rows calls and the policy reads.

    The row is returned to both ``load_rows`` calls — the save reads it, and the
    ``settings_view`` the save returns re-reads it.
    """
    rows = [workspace_row] if workspace_row else []
    return FakeSession(
        scalars_sequence=[rows, rows, []],
        scalar_rows=[None, None, None],
    )


def _workspace_row(**overrides):
    return _model_row(user_id=None, scope="workspace", **overrides)


def test_a_detected_claude_is_saved_with_its_own_model():
    workspace_row = _workspace_row()
    session = _save_session(workspace_row)
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        settings=_settings_namespace(agent_backends_enabled=True),
        environ=ENV,
        backend_probe=_probe(_health()),
    )
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}
    assert workspace_row.tutor_backend_kind == "cli"
    assert workspace_row.tutor_backend_id == "claude"
    assert workspace_row.tutor_backend_model is None
    audit = [row for row in session.added if isinstance(row, settings_service.AgentSettingsAudit)]
    assert audit and audit[-1].action == "settings_saved"
    assert audit[-1].changed_fields == ["tutor_backend"]


def test_saving_the_same_choice_again_is_not_a_change():
    workspace_row = _workspace_row(
        tutor_backend_kind="cli", tutor_backend_id="claude", tutor_backend_model=None
    )
    session = _save_session(workspace_row)
    settings_service.save_settings(
        session,
        member("admin"),
        {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        settings=_settings_namespace(agent_backends_enabled=True),
        environ=ENV,
        backend_probe=_probe(_health()),
    )
    audit = [row for row in session.added if isinstance(row, settings_service.AgentSettingsAudit)]
    assert not audit


def test_a_backend_that_lists_models_saves_one_of_them():
    workspace_row = _workspace_row()
    session = _save_session(workspace_row)
    body = settings_service.save_settings(
        session,
        member("admin"),
        {"tutor_backend": {"kind": "cli", "id": "codex", "model": "gpt-5.5"}},
        settings=_settings_namespace(agent_backends_enabled=True),
        environ=ENV,
        backend_probe=_probe(
            _health("codex", policy="conditions", models=[{"id": "gpt-5.5", "label": "GPT-5.5"}])
        ),
    )
    assert body["tutor_backend"] == {"kind": "cli", "id": "codex", "model": "gpt-5.5"}
    assert workspace_row.tutor_backend_model == "gpt-5.5"


def test_provider_kind_and_null_clear_the_choice():
    for value in ({"kind": "provider"}, None):
        workspace_row = _workspace_row(
            tutor_backend_kind="cli", tutor_backend_id="claude", tutor_backend_model=None
        )
        session = _save_session(workspace_row)
        body = settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": value},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health()),
        )
        assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}
        assert workspace_row.tutor_backend_kind is None
        assert workspace_row.tutor_backend_id is None


def test_an_absent_tutor_backend_field_leaves_the_choice_alone():
    workspace_row = _workspace_row(
        tutor_backend_kind="cli", tutor_backend_id="claude", tutor_backend_model=None
    )
    session = _save_session(workspace_row)
    settings_service.save_settings(
        session,
        member("admin"),
        {"limits": {"tenant": {"daily_usd": 2.0}}},
        settings=_settings_namespace(agent_backends_enabled=True),
        environ=ENV,
    )
    assert workspace_row.tutor_backend_id == "claude"


def test_the_view_reports_the_provider_default_when_nothing_is_chosen():
    session = FakeSession(scalars_sequence=[[], []], scalar_rows=[None, None])
    body = settings_view(session, member(), environ=ENV)
    # `profile_id` is always present on the provider kind: null is the API provider default,
    # a string names the personal profile the tutor starts from (R1b).
    assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}


def test_the_view_reports_the_user_row_choice_over_the_workspace_row():
    # An admin's own CLI row wins over the workspace row (item 548: a learner's own CLI row
    # no longer reads as CLI, see the demotion arm below).
    user = _model_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="codex")
    session = FakeSession(scalars_sequence=[[user, workspace], []], scalar_rows=[None, None])
    body = settings_view(session, member("admin"), environ=ENV)
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}


def test_a_demoted_learner_own_cli_row_reads_the_provider_default():
    """Item 548: an own CLI choice saved as admin does not survive a demotion to learner."""
    user = _model_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[user])
    assert settings_service.saved_tutor_backend(session, member()) is None

    view_session = FakeSession(scalars_sequence=[[user], []], scalar_rows=[None, None])
    body = settings_view(view_session, member(), environ=ENV)
    assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}


def test_the_desktop_owner_still_reads_their_own_cli_row(monkeypatch):
    """Item 548: AUTH-off desktop / owner role keeps driving a local CLI."""
    from mytutoros.services import auth

    monkeypatch.setattr(auth, "AUTH_ENABLED", False)
    user = _model_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[user])
    assert settings_service.saved_tutor_backend(session, member("owner")) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }

    view_session = FakeSession(scalars_sequence=[[user], []], scalar_rows=[None, None])
    body = settings_view(view_session, member("owner"), environ=ENV)
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}

    # The AUTH-off caller shape with no workspace roles (a TokenPayload-like caller) is judged by
    # ``may_drive_local_cli``, which answers True for every caller while auth is off (single-user
    # desktop); with auth on, only an admin of that shape passes, and a non-admin fails closed.
    token_admin = SimpleNamespace(user_id=MEMBER, tenant_id=TENANT, is_admin=True)
    token_member = SimpleNamespace(user_id=MEMBER, tenant_id=TENANT, is_admin=False)
    assert settings_service.saved_tutor_backend(FakeSession(scalars_rows=[user]), token_admin) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }
    monkeypatch.setattr(auth, "AUTH_ENABLED", True)
    assert settings_service.saved_tutor_backend(FakeSession(scalars_rows=[user]), token_admin) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }
    assert (
        settings_service.saved_tutor_backend(FakeSession(scalars_rows=[user]), token_member) is None
    )


def test_a_member_with_no_own_row_does_not_inherit_a_workspace_cli_choice():
    """Item 538: the CLI choice is admin-gated at save; a member with no own row gets provider."""
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[workspace])
    assert settings_service.saved_tutor_backend(session, member()) is None

    view_session = FakeSession(scalars_sequence=[[workspace], []], scalar_rows=[None, None])
    body = settings_view(view_session, member(), environ=ENV)
    assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}


@pytest.mark.parametrize("role", ("admin", "owner"))
def test_an_admin_with_no_own_row_still_reads_the_workspace_cli_choice(role):
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[workspace])
    assert settings_service.saved_tutor_backend(session, member(role)) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }

    view_session = FakeSession(scalars_sequence=[[workspace], []], scalar_rows=[None, None])
    body = settings_view(view_session, member(role), environ=ENV)
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}


def test_a_platform_operator_with_no_own_row_still_reads_the_workspace_cli_choice():
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[workspace])
    assert settings_service.saved_tutor_backend(session, operator()) == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }


def test_a_member_with_their_own_provider_row_keeps_the_provider_path():
    user = _model_row(provider="openai", model="gpt-4o-mini")
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[user, workspace])
    assert settings_service.saved_tutor_backend(session, member()) is None


def test_an_admin_with_their_own_cli_row_reads_their_own_choice():
    user = _model_row(
        tutor_backend_kind="cli",
        tutor_backend_id="codex",
        tutor_backend_model="gpt-5.5",
    )
    workspace = _workspace_row(tutor_backend_kind="cli", tutor_backend_id="claude")
    session = FakeSession(scalars_rows=[user, workspace])
    assert settings_service.saved_tutor_backend(session, member("admin")) == {
        "kind": "cli",
        "id": "codex",
        "model": "gpt-5.5",
    }


def test_an_unknown_backend_is_refused_against_what_detection_reports():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "mystery", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health()),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "unknown_backend"


def test_a_backend_that_detection_says_is_signed_out_is_refused():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health(signed_in=False, available=False)),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "not_available"


def test_a_pending_backend_cannot_become_the_tutor_backend():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "codex", "model": "gpt-5.5"}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(
                _health("codex", policy="pending", models=[{"id": "gpt-5.5", "label": "GPT-5.5"}])
            ),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "policy_pending"


def test_a_blocked_backend_is_refused_even_when_healthy():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "antigravity", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health("antigravity", policy="blocked", available=False)),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "policy_blocked"


def test_opencode_stays_behind_its_per_provider_guard():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {
                "tutor_backend": {
                    "kind": "cli",
                    "id": "opencode",
                    "model": "aibox/ds/deepseek-flash",
                }
            },
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(
                _health("opencode", models=[{"id": "aibox/ds/deepseek-flash", "label": "x"}])
            ),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "provider_guard"


def test_an_unknown_sign_in_cannot_be_selected():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health(signed_in=None)),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "sign_in_unknown"


def test_the_choice_is_refused_while_backends_are_disabled():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=False),
            environ=ENV,
            backend_probe=_probe(_health()),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "disabled"


def test_a_model_the_tool_did_not_report_is_refused():
    session = _save_session(_workspace_row())
    # claude lists no models until the ACP client exists: any model id is unreported.
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member("admin"),
            {"tutor_backend": {"kind": "cli", "id": "claude", "model": "claude-sonnet-4-5"}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health()),
        )
    assert refused.value.details["fields"]["tutor_backend"] == "unknown_model"


def test_a_listed_backend_needs_one_of_its_reported_models():
    healthy = _health("codex", policy="conditions", models=[{"id": "gpt-5.5", "label": "G"}])
    for body, expected in (
        ({"kind": "cli", "id": "codex", "model": None}, "model_required"),
        ({"kind": "cli", "id": "codex", "model": "gpt-4o"}, "unknown_model"),
    ):
        session = _save_session(_workspace_row())
        with pytest.raises(PlatformError) as refused:
            settings_service.save_settings(
                session,
                member("admin"),
                {"tutor_backend": body},
                settings=_settings_namespace(agent_backends_enabled=True),
                environ=ENV,
                backend_probe=_probe(healthy),
            )
        assert refused.value.details["fields"]["tutor_backend"] == expected


def test_a_malformed_choice_is_a_field_error():
    for value, expected in (("claude", "invalid"), ({"kind": "ssh"}, "invalid_kind")):
        session = _save_session(_workspace_row())
        with pytest.raises(PlatformError) as refused:
            settings_service.save_settings(
                session,
                member("admin"),
                {"tutor_backend": value},
                settings=_settings_namespace(agent_backends_enabled=True),
                environ=ENV,
                backend_probe=_probe(_health()),
            )
        assert refused.value.details["fields"]["tutor_backend"] == expected


def test_only_a_workspace_admin_may_choose_the_tutor_backend():
    session = _save_session(_workspace_row())
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            session,
            member(),
            {"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
            settings=_settings_namespace(agent_backends_enabled=True),
            environ=ENV,
            backend_probe=_probe(_health()),
        )
    assert refused.value.code == "forbidden"
