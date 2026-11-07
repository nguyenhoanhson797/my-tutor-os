"""Objectivity guard for facts the system writes about a learner on its own.

Ported from MyTutorOS's consolidator guard (``services/memory/consolidator/guards.py``).
That package reads per-user files, so the platform keeps its own copy of the list and the
check instead of importing it.
"""

import re

BANNED_PHRASES = (
    # English absolutes
    "deeply",
    "truly",
    "mastered",
    "expert in",
    "passionate",
    "loves",
    "hates",
    "always",
    "never",
    "fully understands",
    # Chinese absolutes
    "深刻",
    "彻底",
    "完美掌握",
    "完美理解",
    "完全理解",
    "完全掌握",
    "专家",
    "热爱",
    "总是",
    "从来不",
)

_QUOTED = re.compile(r"「[^」]*」|\"[^\"]*\"")


def has_banned(text: str) -> bool:
    """True when a banned phrase appears outside every quote.

    A verbatim quotation of the learner may contain an otherwise banned absolute, so
    quoted regions (「…」 or "…") are removed before the check.
    """
    stripped = _QUOTED.sub("", text).lower()
    return any(phrase in stripped for phrase in BANNED_PHRASES)
