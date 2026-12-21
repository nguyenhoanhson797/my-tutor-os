"""HTTP contract for the personal provider profiles (R1b, 0.0.8 slice 2d).

Runs against a real PostgreSQL schema like the other platform agent route tests. It proves the
personal ownership boundary, the create/rename/delete flow, the model-list replace and its
validation, that a key is write-only, that deleting a profile the saved tutor still names is
refused (no auto-reset), and the narrow admin-gate exemption: a member may save their own
profile as the tutor on their own row, but every other endpoint write still needs an admin.
"""

import base64
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, update

from mytutoros.platform.agent import keyvault
from mytutoros.platform.agent.models import (
    AgentBackendPrefs,
    AgentModelPrice,
    AgentModelSettings,
    AgentPolicySettings,
    AgentSettingsAudit,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.agent.provider_profiles import first_model_id
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity.models import Membership, User

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}
SENTINEL = "sk-live-4d9a1c7e55f2b8a6"
KEK = bytes([7]) * 32


@pytest.fixture(autouse=True)
def allow_documentation_base_url(monkeypatch):
    """The profile routes re-check the URL with the SSRF guard; that guard has its own tests.

    Stubbing at the provider-profiles boundary keeps this module about the route contract and
    avoids a live DNS answer deciding whether the suite is green.
    """

    from mytutoros.platform.agent import provider_profiles

    monkeypatch.setattr(provider_profiles, "validate_base_url", lambda value: value)


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _csrf(client):
    return client.get("/api/v1/auth/session").json()["csrf_token"]


def _client(pg_factory, tmp_path):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    return TestClient(app)


def _prepare(pg_factory):
    # ProviderModel references ProviderProfile, and AgentModelSettings references it too, so
    # the profile tables are created before the settings tables.
    with pg_factory() as session, session.begin():
        for model in (
            AgentBackendPrefs,
            ProviderProfile,
            ProviderModel,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
            AgentModelPrice,
        ):
            model.__table__.create(session.connection(), checkfirst=True)


def _signup(client):
    email = f"profiles-{uuid4()}@test.invalid"
    response = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Profiles",
            "age_confirmed": True,
        },
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code in (200, 201), response.text
    return email


def _verify(pg_factory, email):
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))


def _login(client, email):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _seed(pg_factory, tmp_path):
    _prepare(pg_factory)
    client = _client(pg_factory, tmp_path)
    email_a = _signup(client)
    _verify(pg_factory, email_a)
    return client, email_a, _login(client, email_a)


def _join_same_tenant(client, pg_factory, email_a, *, role="learner"):
    """A second account in the first owner's workspace, signed in on the same client."""
    with pg_factory() as session:
        tenant_id = session.scalar(
            select(Membership.tenant_id)
            .join(User, User.id == Membership.user_id)
            .where(User.email == email_a)
        )
    email_b = _signup(client)
    _verify(pg_factory, email_b)
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email_b))
        membership = session.scalar(select(Membership).where(Membership.user_id == user_id))
        membership.tenant_id = tenant_id
        membership.role = role
    return email_b, _login(client, email_b)


def _create(
    client,
    headers,
    name="Synthetic provider",
    base_url="https://api.example.test/v1",
):
    response = client.post(
        "/api/v1/agent/providers",
        json={"name": name, "base_url": base_url},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _models(*entries):
    return {"models": list(entries)}


def _wire(model_id, **overrides):
    entry = {
        "model_id": model_id,
        "display_name": None,
        "context_window": None,
        "max_output_tokens": None,
        "multimodal": False,
        "favourite": False,
        "hidden": False,
        "reasoning_effort": None,
        "extra_params": {},
    }
    entry.update(overrides)
    return entry


def test_a_profile_is_private_to_its_owner(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, email_a, headers_a = _seed(pg_factory, tmp_path)
    profile = _create(client, headers_a)
    profile_id = profile["id"]

    # A second member of the same workspace: the row is keyed by (tenant_id, user_id), so the
    # profile must be invisible even though the tenant matches.
    _, headers_b = _join_same_tenant(client, pg_factory, email_a)
    listed = client.get("/api/v1/agent/providers", headers=headers_b)
    assert listed.status_code == 200, listed.text
    assert listed.json() == {"providers": []}

    attempts = [
        ("PATCH", "", {"name": "Stolen"}),
        ("DELETE", "", None),
        ("PUT", "/models", _models({"model_id": "theirs"})),
        ("PUT", "/key", {"api_key": SENTINEL}),
    ]
    for method, suffix, body in attempts:
        response = client.request(
            method,
            f"/api/v1/agent/providers/{profile_id}{suffix}",
            json=body,
            headers=headers_b,
        )
        assert response.status_code == 404, (method, suffix, response.status_code, response.text)

    # The owner still sees it, untouched.
    headers_a = _login(client, email_a)
    listed = client.get("/api/v1/agent/providers", headers=headers_a).json()
    assert [item["id"] for item in listed["providers"]] == [profile_id]
    assert listed["providers"][0]["name"] == "Synthetic provider"


def test_create_rename_delete(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)

    created = _create(client, headers)
    assert created["name"] == "Synthetic provider"
    assert created["base_url"] == "https://api.example.test/v1"
    assert created["has_key"] is False
    assert created["key_last4"] is None
    assert created["key_updated_at"] is None
    assert created["models"] == []

    # The name is unique per owner, case-insensitively.
    duplicate = client.post(
        "/api/v1/agent/providers",
        json={"name": "synthetic PROVIDER"},
        headers=headers,
    )
    assert duplicate.status_code == 422, duplicate.text
    assert duplicate.json()["details"]["fields"] == {"name": "name_taken"}

    missing = client.post("/api/v1/agent/providers", json={}, headers=headers)
    assert missing.status_code == 422, missing.text
    assert missing.json()["details"]["fields"] == {"name": "required"}

    renamed = client.patch(
        f"/api/v1/agent/providers/{created['id']}",
        json={"name": "Renamed provider", "base_url": None},
        headers=headers,
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["name"] == "Renamed provider"
    assert renamed.json()["base_url"] is None

    stored = client.get("/api/v1/agent/providers", headers=headers)
    assert stored.status_code == 200
    assert stored.headers["Cache-Control"] == "no-store"
    assert [item["name"] for item in stored.json()["providers"]] == ["Renamed provider"]

    deleted = client.delete(f"/api/v1/agent/providers/{created['id']}", headers=headers)
    assert deleted.status_code == 204, deleted.text
    assert client.get("/api/v1/agent/providers", headers=headers).json() == {"providers": []}


def test_the_enabled_flag_round_trips_and_leaves_a_disabled_profile_out_of_the_model_list(
    pg_factory, tmp_path
):
    client, _, headers = _seed(pg_factory, tmp_path)
    created = _create(client, headers)
    assert created["enabled"] is True

    off = client.patch(
        f"/api/v1/agent/providers/{created['id']}", json={"enabled": False}, headers=headers
    )
    assert off.status_code == 200, off.text
    assert off.json()["enabled"] is False

    listed = client.get("/api/v1/agent/providers", headers=headers).json()["providers"]
    assert [item["enabled"] for item in listed] == [False]

    not_a_bool = client.patch(
        f"/api/v1/agent/providers/{created['id']}", json={"enabled": "false"}, headers=headers
    )
    assert not_a_bool.status_code == 422, not_a_bool.text
    assert not_a_bool.json()["details"]["fields"] == {"enabled": "must_be_boolean"}

    on = client.patch(
        f"/api/v1/agent/providers/{created['id']}", json={"enabled": True}, headers=headers
    )
    assert on.status_code == 200, on.text
    assert on.json()["enabled"] is True


def test_the_endpoint_type_round_trips_and_is_validated(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)

    # A profile that never chose one reads as auto: the current resolution.
    created = _create(client, headers)
    assert created["api_format"] == "auto"

    made = client.post(
        "/api/v1/agent/providers",
        json={
            "name": "Responses provider",
            "base_url": "https://api.example.test/v1",
            "api_format": "openai_responses",
        },
        headers=headers,
    )
    assert made.status_code == 201, made.text
    assert made.json()["api_format"] == "openai_responses"

    profile_id = created["id"]
    path = f"/api/v1/agent/providers/{profile_id}"
    for value in ("openai_chat", "openai_responses", "anthropic"):
        saved = client.patch(path, json={"api_format": value}, headers=headers)
        assert saved.status_code == 200, saved.text
        assert saved.json()["api_format"] == value
        listed = client.get("/api/v1/agent/providers", headers=headers).json()["providers"]
        assert next(item for item in listed if item["id"] == profile_id)["api_format"] == value

    # An absent field keeps the stored value; an explicit null clears it back to auto.
    kept = client.patch(path, json={"name": "Renamed"}, headers=headers)
    assert kept.json()["api_format"] == "anthropic"
    cleared = client.patch(path, json={"api_format": None}, headers=headers)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["api_format"] == "auto"

    for bad, fields in (
        ("grpc", {"api_format": "unknown_api_format"}),
        ("", {"api_format": "unknown_api_format"}),
    ):
        refused = client.patch(path, json={"api_format": bad}, headers=headers)
        assert refused.status_code == 422, refused.text
        assert refused.json()["details"]["fields"] == fields


def test_models_replace_and_validation_leave_the_previous_list_intact(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    path = f"/api/v1/agent/providers/{profile['id']}/models"

    first = _wire(
        "model-a",
        display_name="Model A",
        context_window=128000,
        max_output_tokens=4096,
        multimodal=True,
        reasoning_effort="high",
        extra_params={"reasoning": {"effort": "high"}},
    )
    second = _wire("model-b")
    saved = client.put(path, json=_models(first, second), headers=headers)
    assert saved.status_code == 200, saved.text
    assert saved.json()["models"] == [first, second]

    # Re-saving the same ids is the edit path the UI uses. It must not collide with the
    # unique (profile_id, model_id) when the old rows are replaced.
    again = client.put(path, json=_models(first, second), headers=headers)
    assert again.status_code == 200, again.text
    assert again.json()["models"] == [first, second]

    replaced = client.put(path, json=_models({"model_id": "model-c"}), headers=headers)
    assert replaced.status_code == 200, replaced.text
    assert replaced.json()["models"] == [_wire("model-c")]

    refusals = [
        (
            _models({"model_id": "dup"}, {"model_id": "DUP"}),
            {"models": "duplicate_model_id"},
        ),
        (
            _models({"model_id": "zero", "context_window": 0}),
            {"models": "context_window_must_be_positive"},
        ),
        (
            _models({"model_id": "loud", "reasoning_effort": "ultra"}),
            {"models": "unknown_reasoning_effort"},
        ),
        (
            _models({"model_id": "fat", "extra_params": {"k": "x" * 4000}}),
            {"models": "extra_params_too_long"},
        ),
    ]
    for body, fields in refusals:
        refused = client.put(path, json=body, headers=headers)
        assert refused.status_code == 422, refused.text
        assert refused.json()["details"]["fields"] == fields

    # Nothing from a refused save reached the stored list.
    stored = client.get("/api/v1/agent/providers", headers=headers).json()
    assert [entry["model_id"] for entry in stored["providers"][0]["models"]] == ["model-c"]

    # An empty list is a valid save: the profile keeps its info and offers no model yet.
    emptied = client.put(path, json=_models(), headers=headers)
    assert emptied.status_code == 200, emptied.text
    assert emptied.json()["models"] == []


def test_model_picker_flags_round_trip_and_shape_the_chat_list(pg_factory, tmp_path, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    path = f"/api/v1/agent/providers/{profile['id']}/models"

    plain = _wire("plain-model")
    star = _wire("star-model", favourite=True)
    secret = _wire("secret-model", hidden=True)
    saved = client.put(path, json=_models(plain, star, secret), headers=headers)
    assert saved.status_code == 200, saved.text
    assert saved.json()["models"] == [plain, star, secret]

    # The flags ride the wholesale save and survive a reload.
    listed = client.get("/api/v1/agent/providers", headers=headers).json()
    assert listed["providers"][0]["models"] == [plain, star, secret]

    keyed = client.put(
        f"/api/v1/agent/providers/{profile['id']}/key", json={"api_key": SENTINEL}, headers=headers
    )
    assert keyed.status_code == 200, keyed.text

    chat = client.get("/api/v1/agent/models", headers=headers)
    assert chat.status_code == 200, chat.text
    options = chat.json()["options"]
    # The favourite sorts first within the profile; the hidden model is not offered.
    assert [o["model_id"] for o in options] == ["star-model", "plain-model"]
    assert options[0]["favourite"] is True
    assert options[0]["hidden"] is False

    # The ruling: a saved tutor choice naming the hidden model keeps resolving, and the
    # picker still lists it — labelled hidden — as the default, so the composer never
    # names a setting the chat does not use. Hide applies to new picks only.
    choice = client.put(
        "/api/v1/agent/settings",
        json={
            "tutor_backend": {
                "kind": "profile",
                "profile_id": profile["id"],
                "model": "secret-model",
            }
        },
        headers=headers,
    )
    assert choice.status_code == 200, choice.text

    chat = client.get("/api/v1/agent/models", headers=headers)
    assert chat.status_code == 200, chat.text
    body = chat.json()
    assert [o["model_id"] for o in body["options"]] == [
        "star-model",
        "plain-model",
        "secret-model",
    ]
    kept = body["options"][2]
    assert kept["hidden"] is True
    assert body["default"] == {"profile_id": profile["id"], "model_id": "secret-model"}
    assert body["default_source"] == "saved"


def test_the_key_is_write_only_and_bound_to_its_profile(pg_factory, tmp_path, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    path = f"/api/v1/agent/providers/{profile['id']}/key"

    saved = client.put(path, json={"api_key": SENTINEL}, headers=headers)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["has_key"] is True
    assert body["key_last4"] == SENTINEL[-4:]
    assert body["key_updated_at"] is not None
    assert SENTINEL not in saved.text

    listed = client.get("/api/v1/agent/providers", headers=headers)
    assert SENTINEL not in listed.text
    assert listed.json()["providers"][0]["key_last4"] == SENTINEL[-4:]

    rotated = client.put(path, json={"api_key": "sk-live-99998888"}, headers=headers)
    assert rotated.status_code == 200, rotated.text
    assert rotated.json()["key_last4"] == "8888"
    assert "sk-live-99998888" not in rotated.text

    # The row holds sealed material, and it opens only under this profile's own AAD.
    with pg_factory() as session:
        row = session.get(ProviderProfile, UUID(profile["id"]))
        assert row.key_ciphertext and "sk-live-99998888" not in row.key_ciphertext
        assert (
            keyvault.open_sealed(
                keyvault.load_kek(),
                row.key_ciphertext,
                aad=keyvault.generation(row.tenant_id, row.id, "profile"),
            )
            == "sk-live-99998888"
        )
        with pytest.raises(keyvault.KeyVaultError):
            keyvault.open_sealed(
                keyvault.load_kek(),
                row.key_ciphertext,
                aad=keyvault.generation(row.tenant_id, uuid4(), "profile"),
            )

    too_short = client.put(path, json={"api_key": "short"}, headers=headers)
    assert too_short.status_code == 422, too_short.text
    assert too_short.json()["details"]["fields"] == {"api_key": "too_short"}

    empty = client.put(path, json={"api_key": ""}, headers=headers)
    assert empty.status_code == 422, empty.text
    assert empty.json()["details"]["fields"] == {"api_key": "required"}


def test_delete_is_blocked_while_the_saved_tutor_names_the_profile(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    profile_id = profile["id"]
    client.put(
        f"/api/v1/agent/providers/{profile_id}/models",
        json=_models({"model_id": "model-a"}, {"model_id": "model-b"}),
        headers=headers,
    )

    # The model may be omitted: the first listed model becomes the stored default.
    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "profile", "profile_id": profile_id}},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["tutor_backend"] == {
        "kind": "provider",
        "profile_id": profile_id,
        "model": "model-a",
    }

    blocked = client.delete(f"/api/v1/agent/providers/{profile_id}", headers=headers)
    assert blocked.status_code == 422, blocked.text
    assert blocked.json()["details"]["fields"] == {"profile": "in_use_by_tutor"}
    # No auto-reset: the choice is still there and the profile still exists.
    assert client.get("/api/v1/agent/settings", headers=headers).json()["tutor_backend"] == {
        "kind": "provider",
        "profile_id": profile_id,
        "model": "model-a",
    }
    assert len(client.get("/api/v1/agent/providers", headers=headers).json()["providers"]) == 1

    # Changing the tutor first is the documented way out; then the delete succeeds.
    cleared = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "provider"}},
        headers=headers,
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["tutor_backend"] == {"kind": "provider", "profile_id": None}
    assert (
        client.delete(f"/api/v1/agent/providers/{profile_id}", headers=headers).status_code == 204
    )


def test_a_profile_tutor_is_personal_but_other_endpoint_writes_still_need_admin(
    pg_factory, tmp_path
):
    client, email_a, _ = _seed(pg_factory, tmp_path)
    _, headers_b = _join_same_tenant(client, pg_factory, email_a, role="learner")

    # A member can create and edit their own profile without the admin gate.
    profile = _create(client, headers_b, name="Member provider")
    profile_id = profile["id"]
    client.put(
        f"/api/v1/agent/providers/{profile_id}/models",
        json=_models({"model_id": "member-model"}),
        headers=headers_b,
    )

    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "profile", "profile_id": profile_id}},
        headers=headers_b,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["tutor_backend"] == {
        "kind": "provider",
        "profile_id": profile_id,
        "model": "member-model",
    }

    # The choice lives on the member's own row, never on the workspace row.
    with pg_factory() as session:
        rows = session.scalars(select(AgentModelSettings)).all()
        assert [(row.scope, row.tutor_backend_kind) for row in rows] == [("user", "profile")]
        assert rows[0].tutor_backend_profile_id == UUID(profile_id)

    # The exemption is the tutor field only: the endpoint pair still needs an admin.
    refused = client.put("/api/v1/agent/settings", json={"model": "gpt-4o"}, headers=headers_b)
    assert refused.status_code == 403, refused.text
    mixed = client.put(
        "/api/v1/agent/settings",
        json={
            "tutor_backend": {"kind": "profile", "profile_id": profile_id},
            "base_url": "https://api.example.test/v1",
        },
        headers=headers_b,
    )
    assert mixed.status_code == 403, mixed.text

    # A model the profile does not list is refused; another owner's profile is unknown.
    unknown_model = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "profile", "profile_id": profile_id, "model": "nope"}},
        headers=headers_b,
    )
    assert unknown_model.status_code == 422, unknown_model.text
    assert unknown_model.json()["details"]["fields"] == {"tutor_backend": "unknown_model"}

    foreign = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "profile", "profile_id": str(uuid4())}},
        headers=headers_b,
    )
    assert foreign.status_code == 422, foreign.text
    assert foreign.json()["details"]["fields"] == {"tutor_backend": "unknown_profile"}


def test_profile_routes_require_a_signed_in_account(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path)
    assert client.get("/api/v1/agent/providers").status_code == 401
    profile_id = uuid4()
    writes = [
        client.post("/api/v1/agent/providers", json={"name": "x"}),
        client.patch(f"/api/v1/agent/providers/{profile_id}", json={"name": "x"}),
        client.delete(f"/api/v1/agent/providers/{profile_id}"),
        client.put(f"/api/v1/agent/providers/{profile_id}/models", json=_models()),
        client.put(f"/api/v1/agent/providers/{profile_id}/key", json={"api_key": SENTINEL}),
    ]
    # CSRF is checked before a session is resolved, so an anonymous write is 401 or 403;
    # the settings routes accept either for the same reason.
    assert {response.status_code for response in writes} <= {401, 403}


def _saved_order(client, headers, profile_id):
    listed = client.get("/api/v1/agent/providers", headers=headers).json()["providers"]
    (row,) = [item for item in listed if item["id"] == profile_id]
    return [model["model_id"] for model in row["models"]]


def test_the_saved_model_order_is_the_order_the_member_set_and_survives_a_reload(
    pg_factory, tmp_path
):
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    path = f"/api/v1/agent/providers/{profile['id']}/models"
    # Neither list is alphabetical, so an order that fell back to model_id would show here.
    zeta, alpha, mid = _wire("zeta-model"), _wire("alpha-model"), _wire("mid-model")

    saved = client.put(path, json=_models(zeta, alpha, mid), headers=headers)
    assert saved.status_code == 200, saved.text
    assert [m["model_id"] for m in saved.json()["models"]] == [
        "zeta-model",
        "alpha-model",
        "mid-model",
    ]
    assert _saved_order(client, headers, profile["id"]) == [
        "zeta-model",
        "alpha-model",
        "mid-model",
    ]

    # Move the last model to the top, save, and read it back: the new order is what comes back.
    moved = client.put(path, json=_models(mid, zeta, alpha), headers=headers)
    assert moved.status_code == 200, moved.text
    assert _saved_order(client, headers, profile["id"]) == [
        "mid-model",
        "zeta-model",
        "alpha-model",
    ]


def _stamps(pg_factory, profile_id):
    """Each stored model's created_at, keyed by model id: the value every read sorts on."""
    with pg_factory() as session:
        rows = session.execute(
            select(ProviderModel.model_id, ProviderModel.created_at).where(
                ProviderModel.profile_id == UUID(profile_id)
            )
        ).all()
    return dict(rows)


def test_each_save_stamps_the_models_strictly_in_the_saved_order(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    profile = _create(client, headers)
    path = f"/api/v1/agent/providers/{profile['id']}/models"
    zeta, alpha, mid = _wire("zeta-model"), _wire("alpha-model"), _wire("mid-model")

    # The three models are written from one clock read, so the order must come from the position
    # in the list, not from the clock: the stored created_at values rise in the saved order.
    saved = client.put(path, json=_models(zeta, alpha, mid), headers=headers)
    assert saved.status_code == 200, saved.text
    order = [m["model_id"] for m in saved.json()["models"]]
    stamps = _stamps(pg_factory, profile["id"])
    in_order = [stamps[model_id] for model_id in order]
    assert all(earlier < later for earlier, later in zip(in_order, in_order[1:]))

    # Move the last model to the top. The second save is strictly ordered again, and the default
    # model a turn starts from is the one now at the top of the saved order.
    moved = client.put(path, json=_models(mid, zeta, alpha), headers=headers)
    assert moved.status_code == 200, moved.text
    order = [m["model_id"] for m in moved.json()["models"]]
    assert order[0] == "mid-model"
    stamps = _stamps(pg_factory, profile["id"])
    in_order = [stamps[model_id] for model_id in order]
    assert all(earlier < later for earlier, later in zip(in_order, in_order[1:]))
    with pg_factory() as session:
        assert first_model_id(session, UUID(profile["id"])) == "mid-model"
