"""Provider/model/key resolution and the price gate (BYOK contract 04, gates R1-R5)."""

import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import keyvault, model_settings
from mytutoros.platform.agent.model_settings import (
    Layer,
    permissions_for,
    price_for,
    require_price,
    resolve_credential,
    resolve_metadata,
)
from mytutoros.platform.errors import PlatformError

SENTINEL = "sk-sentinel-7c1d3a90e5"
TENANT = str(uuid4())
USER = str(uuid4())
KEK = bytes([9]) * 32


def _environ(key=SENTINEL, basic=True):
    env = {"PLATFORM_AGENT_KEY_ENCRYPTION_KEY": base64.urlsafe_b64encode(KEK).decode()}
    if basic:
        env.update(
            {
                "PLATFORM_LLM_PROVIDER": "env-provider",
                "PLATFORM_LLM_MODEL": "env-model",
                "PLATFORM_LLM_BASE_URL": "https://env.example/v1",
                "PLATFORM_LLM_API_KEY": key,
            }
        )
    return env


def _sealed(provider="openai", scope=USER, key=SENTINEL):
    return keyvault.seal(KEK, key, aad=keyvault.generation(TENANT, scope, provider))


def test_precedence_is_user_then_workspace_then_environment():
    user = Layer(provider="user-provider", model="user-model")
    workspace = Layer(provider="ws-provider", model="ws-model", base_url="https://ws.example/v1")
    resolved = resolve_metadata(user, workspace, allow_platform_key=False, environ=_environ())
    assert (resolved.provider, resolved.model) == ("user-provider", "user-model")
    assert resolved.base_url == "https://ws.example/v1"


def test_environment_fills_only_the_fields_no_row_sets():
    user = Layer(model="user-model")
    resolved = resolve_metadata(user, Layer(), allow_platform_key=False, environ=_environ())
    assert resolved.provider == "env-provider"
    assert resolved.model == "user-model"
    assert resolved.base_url == "https://env.example/v1"


def test_key_source_follows_the_same_order_and_platform_needs_the_flag():
    env = _environ()
    user = Layer(provider="openai", key_ciphertext=_sealed(), key_last4="e5hf")
    workspace = Layer(provider="openai", key_ciphertext=_sealed(scope=TENANT), key_last4="e5hf")

    assert (
        resolve_metadata(user, workspace, allow_platform_key=False, environ=env).key_source
        == "user"
    )
    assert (
        resolve_metadata(Layer(), workspace, allow_platform_key=False, environ=env).key_source
        == "workspace"
    )
    assert (
        resolve_metadata(Layer(), Layer(), allow_platform_key=False, environ=env).key_source
        == "none"
    )
    assert (
        resolve_metadata(Layer(), Layer(), allow_platform_key=True, environ=env).key_source
        == "platform"
    )


def test_metadata_never_decrypts_so_a_read_cannot_fail_on_the_key():
    broken = Layer(key_ciphertext="v1.not-a-real-ciphertext", key_last4="e5hf")
    resolved = resolve_metadata(broken, Layer(), allow_platform_key=False, environ=_environ())
    assert resolved.key_source == "user"
    assert resolved.key_last4 == "e5hf"
    assert resolved.api_key is None


def test_credential_decrypts_the_winning_layer_only():
    env = _environ()
    user = Layer(
        provider="openai", key_ciphertext=_sealed(key="sk-user-key-0001"), key_last4="0001"
    )
    workspace = Layer(
        provider="openai",
        key_ciphertext=_sealed(scope=TENANT, key="sk-ws-key-0002"),
        key_last4="0002",
    )

    from_user = resolve_credential(
        user, workspace, tenant_id=TENANT, user_id=USER, allow_platform_key=False, environ=env
    )
    assert from_user.api_key == "sk-user-key-0001"
    assert from_user.key_source == "user"

    from_workspace = resolve_credential(
        Layer(), workspace, tenant_id=TENANT, user_id=USER, allow_platform_key=False, environ=env
    )
    assert from_workspace.api_key == "sk-ws-key-0002"
    assert from_workspace.key_source == "workspace"


def test_a_member_url_cannot_take_a_workspace_or_platform_key():
    # The member's own row supplies only the base URL; the winning key belongs to a higher
    # layer. Sending it to the member-chosen endpoint would hand the workspace/platform key
    # to a server the member controls, so the credential refuses before any decryption.
    env = _environ()
    member_url = Layer(base_url="https://member.example/v1")
    workspace_key = Layer(
        provider="openai",
        key_ciphertext=_sealed(scope=TENANT, key="sk-ws-key-0002"),
        key_last4="0002",
    )
    with pytest.raises(PlatformError) as refused:
        resolve_credential(
            member_url,
            workspace_key,
            tenant_id=TENANT,
            user_id=USER,
            allow_platform_key=False,
            environ=env,
        )
    assert refused.value.details["reason"] == "key_url_layer_mismatch"

    with pytest.raises(PlatformError) as refused:
        resolve_credential(
            member_url,
            Layer(),
            tenant_id=TENANT,
            user_id=USER,
            allow_platform_key=True,
            environ=env,
        )
    assert refused.value.details["reason"] == "key_url_layer_mismatch"

    workspace_url = Layer(base_url="https://member.example/v1")
    with pytest.raises(PlatformError) as refused:
        resolve_credential(
            Layer(),
            workspace_url,
            tenant_id=TENANT,
            user_id=USER,
            allow_platform_key=True,
            environ=env,
        )
    assert refused.value.details["reason"] == "key_url_layer_mismatch"


def test_same_layer_and_higher_layer_urls_still_resolve():
    # Same-layer pairs, and a member key going to a workspace/environment endpoint (the
    # documented per-field precedence), keep working exactly as before.
    env = _environ()
    user = Layer(
        provider="openai",
        base_url="https://user.example/v1",
        key_ciphertext=_sealed(key="sk-user-key-0001"),
        key_last4="0001",
    )
    resolved = resolve_credential(
        user, Layer(), tenant_id=TENANT, user_id=USER, allow_platform_key=False, environ=env
    )
    assert resolved.api_key == "sk-user-key-0001"

    workspace = Layer(
        provider="openai",
        base_url="https://ws.example/v1",
        key_ciphertext=_sealed(scope=TENANT, key="sk-ws-key-0002"),
        key_last4="0002",
    )
    resolved = resolve_credential(
        Layer(),
        workspace,
        tenant_id=TENANT,
        user_id=USER,
        allow_platform_key=False,
        environ=env,
    )
    assert resolved.api_key == "sk-ws-key-0002"

    # A member key with no member URL uses the workspace URL, as contract 04 resolved before.
    user_no_url = Layer(
        provider="openai", key_ciphertext=_sealed(key="sk-user-key-0001"), key_last4="0001"
    )
    resolved = resolve_credential(
        user_no_url,
        workspace,
        tenant_id=TENANT,
        user_id=USER,
        allow_platform_key=False,
        environ=env,
    )
    assert resolved.api_key == "sk-user-key-0001"
    assert resolved.base_url == "https://ws.example/v1"


def test_a_failing_user_key_does_not_fall_back_to_the_workspace_key():
    # R6: silently billing the workspace would be the wrong owner.
    env = _environ()
    user = Layer(provider="openai", key_ciphertext="v1.tampered-ciphertext", key_last4="0001")
    workspace = Layer(provider="openai", key_ciphertext=_sealed(scope=TENANT), key_last4="0002")
    with pytest.raises(PlatformError) as refused:
        resolve_credential(
            user, workspace, tenant_id=TENANT, user_id=USER, allow_platform_key=False, environ=env
        )
    assert refused.value.code == "provider_unavailable"
    assert refused.value.details["reason"] == "key_unreadable"


def test_ciphertext_swapped_between_scopes_fails_to_open():
    env = _environ()
    # A workspace-scoped ciphertext presented as the user's row.
    swapped = Layer(provider="openai", key_ciphertext=_sealed(scope=TENANT), key_last4="0002")
    with pytest.raises(PlatformError) as refused:
        resolve_credential(
            swapped, Layer(), tenant_id=TENANT, user_id=USER, allow_platform_key=False, environ=env
        )
    assert refused.value.details["reason"] == "key_unreadable"


def test_price_lookup_ignores_provider_case():
    rows = [
        SimpleNamespace(provider="OpenAI", model="gpt-4o-mini", in_per_mtok=0.15, out_per_mtok=0.6)
    ]
    assert price_for(rows, "openai", "gpt-4o-mini") == (0.15, 0.6)
    assert price_for(rows, "openai", "unknown") is None


def test_unknown_price_fails_closed_only_when_a_usd_cap_applies():
    capped = SimpleNamespace(
        agent_daily_usd=1.0, agent_global_daily_usd=15.0, agent_global_monthly_usd=200.0
    )
    uncapped = SimpleNamespace(
        agent_daily_usd=0.0, agent_global_daily_usd=0.0, agent_global_monthly_usd=0.0
    )

    with pytest.raises(PlatformError) as refused:
        require_price([], "openai", "mystery-model", settings=capped)
    assert refused.value.details["reason"] == "unknown_price"
    assert refused.value.details["action"] == "set_model_price"
    assert "Set the model price" in refused.value.message
    assert require_price([], "openai", "mystery-model", settings=uncapped) is None


def test_an_uncapped_estimate_is_shown_as_fallback_not_as_a_price():
    from mytutoros.platform.agent.model_settings import prices_view

    uncapped = SimpleNamespace(agent_daily_usd=0.0)
    estimates = prices_view(None, settings=uncapped)
    assert estimates["source"] == "fallback"
    assert estimates["in_per_mtok"] == 0.15 and estimates["out_per_mtok"] == 0.60

    capped = SimpleNamespace(agent_daily_usd=1.0)
    assert prices_view(None, settings=capped) == {
        "in_per_mtok": None,
        "out_per_mtok": None,
        "source": "unset",
    }


def test_permissions_follow_the_role():
    assert permissions_for("member") == {
        "can_edit_settings": False,
        "can_write_workspace_key": False,
        "can_edit_global": False,
    }
    admin = permissions_for("admin")
    assert admin["can_edit_settings"] and admin["can_write_workspace_key"]
    assert admin["can_edit_global"] is False
    assert permissions_for("member", platform_admin=True)["can_edit_global"] is True


def test_resolved_model_repr_hides_the_key():
    resolved = model_settings.ResolvedModel(
        provider="openai",
        model="m",
        base_url=None,
        key_source="user",
        key_last4="0001",
        api_key=SENTINEL,
    )
    assert SENTINEL not in repr(resolved)
