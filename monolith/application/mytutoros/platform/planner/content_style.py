"""The content style a learner saves on their learning profile.

One vocabulary shared by the profile API that stores it (``planner.schemas``) and
the agent that reads it (``platform.agent.content_style``). The pair lives in
``LearningProfile.preferences`` next to the other learner settings, so there is
no second store: ``content_style`` is one of ``STYLES`` and
``content_style_note`` is short free text.

Unknown or missing values read as ``balanced``, the current behaviour, so a row
written by an older or newer client never breaks a turn.
"""

from __future__ import annotations

import re

STYLES = ("balanced", "text_first", "more_visuals", "video_images")
DEFAULT_STYLE = "balanced"
STYLE_KEY = "content_style"
NOTE_KEY = "content_style_note"
#: The stored note cap. The agent bounds it again when building its prompt.
MAX_NOTE_CHARS = 300

_TAG = re.compile(r"</?\s*content_style\s*>", re.IGNORECASE)


def normalize(value: object) -> str:
    """A known style, or ``balanced`` for missing/unknown values."""
    text = str(value or "").strip().lower()
    return text if text in STYLES else DEFAULT_STYLE


def clean_note(value: object) -> str:
    """The note as one bounded, single-line piece of data safe to quote in a prompt.

    Non-strings read as empty. The block's own delimiter is removed so a note can
    never close it early and speak outside it, control characters become spaces,
    and a note over the cap is cut to the cap and ends with the single ellipsis
    character (``…``, U+2026).
    """
    if not isinstance(value, str):
        return ""
    text = _TAG.sub("", value)
    text = "".join(ch if ch.isprintable() else " " for ch in text)
    text = " ".join(text.split())
    if len(text) > MAX_NOTE_CHARS:
        text = text[: MAX_NOTE_CHARS - 1].rstrip() + "…"
    return text
