"""The providers the settings screen may offer, and their default endpoints.

A curated table, not a provider call: the screen must render a picker while the agent is off and
while no key exists. ``PLATFORM_LLM_PROVIDERS`` can narrow or extend the list in a deployment
(``openai,anthropic``); an unknown provider id in a saved setting is accepted only if it is in the
catalog, so a typo cannot leave a workspace pointing at nothing.
"""

from dataclasses import dataclass
import os

DEFAULT_PROVIDERS = (
    ("openai", "OpenAI", ("gpt-4o-mini", "gpt-4.1"), "https://api.openai.com/v1"),
    ("anthropic", "Anthropic", ("claude-sonnet-4",), "https://api.anthropic.com/v1"),
    ("google", "Google", ("gemini-2.0-flash",), "https://generativelanguage.googleapis.com/v1beta"),
    (
        "openai-compatible",
        "OpenAI-compatible endpoint",
        (),
        None,
    ),
)
KNOWN = {entry[0]: entry for entry in DEFAULT_PROVIDERS}


@dataclass(frozen=True)
class ProviderEntry:
    id: str
    label: str
    models: tuple[str, ...]
    default_base_url: str | None


def catalog(environ=None):
    """The advertised list. ``PLATFORM_LLM_PROVIDERS`` filters it; it never invents entries."""
    source = os.environ if environ is None else environ
    wanted = [
        part.strip().lower()
        for part in (source.get("PLATFORM_LLM_PROVIDERS") or "").split(",")
        if part.strip()
    ]
    ids = wanted or list(KNOWN)
    return [
        ProviderEntry(KNOWN[provider_id][0], *KNOWN[provider_id][1:])
        for provider_id in ids
        if provider_id in KNOWN
    ]


def listing(environ=None):
    return [
        {
            "id": entry.id,
            "label": entry.label,
            "models": list(entry.models),
            "default_base_url": entry.default_base_url,
        }
        for entry in catalog(environ)
    ]


def default_base_url(provider):
    entry = KNOWN.get(str(provider or "").strip().lower())
    return entry[3] if entry else None


def known_provider(provider, environ=None):
    provider_id = str(provider or "").strip().lower()
    return any(entry.id == provider_id for entry in catalog(environ))
