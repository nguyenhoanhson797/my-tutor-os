"""The chat loop only streams answers under declared ``call_kind``s.

Which rounds' ``content`` events make up the reply is decided in
``mytutoros.core.trace.ANSWER_BEARING_CALL_KINDS``. A round the chat loop
labels with a kind outside that set would have its text dropped from the
message body, silently — the text streams, the trace shows it, and the
message body loses it.

The former client-half agreement tests were retired under rule (e)(1):
their subject, the duplicated client-side list in
``shouldAppendEventContent`` (``web/lib/stream.ts``), no longer exists
anywhere in the web tree, so there is no second copy left to drift from
the backend list. This backend-half guard is retained.
"""

from __future__ import annotations

from pathlib import Path
import re

from mytutoros.core.trace import ANSWER_BEARING_CALL_KINDS

_REPO_ROOT = Path(__file__).resolve().parents[2]
_AGENT_LOOP_PY = _REPO_ROOT / "mytutoros" / "agents" / "loop" / "agent_loop.py"


def test_the_chat_loop_only_streams_answers_under_declared_kinds() -> None:
    """Every ``call_kind`` the chat loop labels its own rounds with is declared.

    The loop is the one place that streams a user-facing reply through this
    filter, so a kind it introduces without declaring here would have its text
    dropped from the message body.
    """
    source = _AGENT_LOOP_PY.read_text(encoding="utf-8")
    used = set(re.findall(r'call_kind="([a-z_]+)"', source))
    assert used, "expected the chat loop to label its rounds"
    assert used <= set(ANSWER_BEARING_CALL_KINDS), sorted(used - ANSWER_BEARING_CALL_KINDS)
