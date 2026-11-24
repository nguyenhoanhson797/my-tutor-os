"""Facts the home chat agent stages for memory.

The ``memory.remember`` tool never writes. It stages a fact here, and only when the
learner's own message contains the quoted evidence, so a model cannot invent a preference
for them. The task's write phase stores what was staged, after it re-authorizes and re-reads
the personalization switch.
"""

from mytutoros.platform.memory.models import CATEGORIES
from mytutoros.platform.memory.service import remember_stated

MAX_REMEMBERED = 3
# The consolidation job owns "recent"; chat saves only what the learner states about themselves.
REMEMBER_CATEGORIES = tuple(category for category in CATEGORIES if category != "recent")
MAX_TEXT = 300
MIN_QUOTE, MAX_QUOTE = 3, 300


def _normalized(value):
    return " ".join(value.casefold().split())


class MemoryRecorder:
    def __init__(self, message, enabled, max_remembered=None):
        self._message = _normalized(message or "")
        self.enabled = bool(enabled)
        self.facts = []
        # The run's resolved cap, else the built-in default; the rail lives in ``run_limits``.
        self.max_remembered = int(max_remembered or MAX_REMEMBERED)

    def stage(self, category, text, quote):
        """Stage one fact, or raise ``ValueError`` with the reason it was not kept."""
        if not self.enabled:
            raise ValueError("Personalization is off, so nothing is remembered.")
        if category not in REMEMBER_CATEGORIES:
            raise ValueError("Choose profile, preferences or scope.")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= MAX_TEXT:
            raise ValueError("The fact must be 1 to 300 characters.")
        if not isinstance(quote, str) or not MIN_QUOTE <= len(quote.strip()) <= MAX_QUOTE:
            raise ValueError("Quote the learner's own words, 3 to 300 characters.")
        if _normalized(quote) not in self._message:
            raise ValueError("The quote is not in the learner's message.")
        text = text.strip()
        if any(_normalized(fact["text"]) == _normalized(text) for fact in self.facts):
            return
        if len(self.facts) >= self.max_remembered:
            raise ValueError(f"Only {self.max_remembered} facts can be remembered in one reply.")
        self.facts.append({"category": category, "text": text, "quote": quote.strip()})

    def staged(self):
        """The staged facts as the task output carries them, without the quotes."""
        return [{"category": fact["category"], "text": fact["text"]} for fact in self.facts]


def store_remembered(session, actor, task):
    """Store the facts a finished home turn staged, and record which were kept.

    ``remember_stated`` skips a repeat and does nothing when personalization is off, so a
    replayed write adds no row and a switch turned off during the turn stores nothing.
    """
    staged = (task.output or {}).get("remembered") or []
    kept = []
    for fact in staged:
        saved = remember_stated(
            session, actor, category=fact["category"], text=fact["text"], task_id=task.id
        )
        if saved is not None:
            kept.append({"category": fact["category"], "text": fact["text"]})
    task.output = {**task.output, "remembered": kept}
