"""BYOK review gate S1-S4: sealed provider keys."""

import base64
import os

import pytest

from mytutoros.platform.agent import keyvault
from mytutoros.platform.agent.keyvault import KeyVaultError

SENTINEL = "sk-sentinel-2f9a7c0d4b6e"  # test fixture, never a real key
TENANT = "11111111-1111-1111-1111-111111111111"
OTHER_TENANT = "22222222-2222-2222-2222-222222222222"
USER = "33333333-3333-3333-3333-333333333333"
WORKSPACE = "44444444-4444-4444-4444-444444444444"


def _kek(seed=7):
    return bytes([seed]) * keyvault.KEY_BYTES


def _aad(tenant=TENANT, scope=USER, provider="openai"):
    return keyvault.generation(tenant, scope, provider)


def test_seal_round_trips_and_stores_no_plaintext():
    sealed = keyvault.seal(_kek(), SENTINEL, aad=_aad())
    assert sealed.startswith("v1.")
    assert SENTINEL not in sealed
    assert keyvault.open_sealed(_kek(), sealed, aad=_aad()) == SENTINEL


def test_every_seal_uses_a_fresh_nonce():
    first = keyvault.seal(_kek(), SENTINEL, aad=_aad())
    second = keyvault.seal(_kek(), SENTINEL, aad=_aad())
    assert first != second


def test_ciphertext_copied_to_another_row_fails():
    # S4: AAD binds the ciphertext to tenant, owner and provider.
    sealed = keyvault.seal(_kek(), SENTINEL, aad=_aad())
    with pytest.raises(KeyVaultError, match="authentication"):
        keyvault.open_sealed(_kek(), sealed, aad=_aad(tenant=OTHER_TENANT))
    with pytest.raises(KeyVaultError, match="authentication"):
        keyvault.open_sealed(_kek(), sealed, aad=_aad(scope=WORKSPACE))
    with pytest.raises(KeyVaultError, match="authentication"):
        keyvault.open_sealed(_kek(), sealed, aad=_aad(provider="anthropic"))


def test_tampered_ciphertext_fails():
    sealed = keyvault.seal(_kek(), SENTINEL, aad=_aad())
    raw = bytearray(base64.b64decode(sealed[3:]))
    raw[-1] ^= 0x01
    tampered = "v1." + base64.b64encode(bytes(raw)).decode()
    with pytest.raises(KeyVaultError, match="authentication"):
        keyvault.open_sealed(_kek(), tampered, aad=_aad())


def test_wrong_key_encryption_key_fails():
    sealed = keyvault.seal(_kek(7), SENTINEL, aad=_aad())
    with pytest.raises(KeyVaultError, match="authentication"):
        keyvault.open_sealed(_kek(8), sealed, aad=_aad())


def test_unknown_or_truncated_format_is_refused():
    with pytest.raises(KeyVaultError, match="unknown format"):
        keyvault.open_sealed(_kek(), "sk-plaintext", aad=_aad())
    with pytest.raises(KeyVaultError, match="truncated"):
        keyvault.open_sealed(_kek(), "v1." + base64.b64encode(b"short").decode(), aad=_aad())


def test_missing_or_malformed_kek_is_refused(monkeypatch):
    for env in ({}, {keyvault.ENV_NAME: ""}, {keyvault.ENV_NAME: "not base64!!"}):
        with pytest.raises(KeyVaultError):
            keyvault.load_kek(env)
    with pytest.raises(KeyVaultError, match="32 bytes"):
        keyvault.load_kek({keyvault.ENV_NAME: base64.urlsafe_b64encode(b"x" * 16).decode()})
    ok = base64.urlsafe_b64encode(os.urandom(32)).decode()
    assert len(keyvault.load_kek({keyvault.ENV_NAME: ok})) == 32


def test_aad_parts_are_required_and_separator_is_refused():
    with pytest.raises(KeyVaultError):
        keyvault.generation("", USER, "openai")
    with pytest.raises(KeyVaultError):
        keyvault.generation(TENANT, "u|ser", "openai")


def test_last4_is_the_only_key_derived_value():
    assert keyvault.last4(SENTINEL) == SENTINEL[-4:]
    with pytest.raises(KeyVaultError):
        keyvault.last4("short")


def test_errors_never_contain_the_key():
    # A1/A5 in miniature: every refusal path here must stay secret-free.
    attempts = [
        lambda: (
            keyvault.seal(_kek(), SENTINEL, aad=b"x" * 8)
            or keyvault.open_sealed(_kek(), "bad", aad=b"x")
        ),
        lambda: keyvault.open_sealed(_kek(), "v1.bm90LWEta2V5", aad=b"x" * 8),
    ]
    for attempt in attempts:
        try:
            attempt()
        except KeyVaultError as exc:
            assert SENTINEL not in str(exc)
