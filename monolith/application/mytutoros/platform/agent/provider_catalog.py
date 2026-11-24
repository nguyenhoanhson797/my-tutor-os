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

#: What a model can actually take, used for the run-limit rails. Values are the provider's
#: advertised context window and maximum output tokens; the table is a rail, not a default.
#: A model absent from here uses the deployment defaults below, which assume a modern
#: large-context model rather than the old 200k assumption.
MODEL_LIMITS: dict[str, tuple[int, int]] = {
    "gpt-4.1": (1_047_576, 32_768),
    "gpt-4.1-mini": (1_047_576, 32_768),
    "gpt-4o": (128_000, 16_384),
    "gpt-4o-mini": (128_000, 16_384),
    "claude-sonnet-4": (200_000, 64_000),
    "claude-opus-4": (200_000, 32_000),
    "gemini-2.0-flash": (1_048_576, 8_192),
    "gemini-2.5-pro": (1_048_576, 65_536),
}

#: The fallback for an unknown model: a 1M context and a 64k output, configurable per deployment.
DEFAULT_CONTEXT_TOKENS = 1_000_000
DEFAULT_OUTPUT_TOKENS = 64_000


@dataclass(frozen=True)
class ModelLimits:
    context_tokens: int
    output_tokens: int
    source: str


def model_limits(model: str | None, environ=None) -> ModelLimits:
    """The context and output rail for a model, or the deployment's large-context default."""

    source = os.environ if environ is None else environ
    name = str(model or "").strip().lower()
    known = MODEL_LIMITS.get(name)
    if known is not None:
        return ModelLimits(known[0], known[1], "model")
    context = _positive(source.get("PLATFORM_AGENT_MODEL_CONTEXT_DEFAULT"), DEFAULT_CONTEXT_TOKENS)
    output = _positive(source.get("PLATFORM_AGENT_MODEL_OUTPUT_DEFAULT"), DEFAULT_OUTPUT_TOKENS)
    return ModelLimits(context, output, "deployment")


def _positive(raw, fallback: int) -> int:
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    return value if value > 0 else fallback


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
