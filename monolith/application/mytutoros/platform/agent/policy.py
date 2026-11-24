from dataclasses import dataclass
import json
import math
import os
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.errors import PlatformError

TaskType = Literal[
    "tutor",
    "outline",
    "draft_blocks",
    "builder_chat",
    "assist_block",
    "assist_quiz",
    "assist_explain",
    "learner_chat",
    "recommend",
    "home_chat",
]

# Task types that run the tool-enabled ``run_platform_agent`` loop. The legacy
# tutor/outline/draft_blocks types keep the tool-free gateway path.
TOOL_TASK_TYPES = frozenset(
    {
        "builder_chat",
        "assist_block",
        "assist_quiz",
        "assist_explain",
        "learner_chat",
        "recommend",
        "home_chat",
    }
)

# Task types whose tools stage draft operations into a proposal. They need editor access.
WRITE_TASK_TYPES = frozenset({"builder_chat", "assist_block", "assist_quiz"})

# Types that read a learner's enrollments and must never see answer keys.
LEARNER_TASK_TYPES = frozenset({"learner_chat", "recommend", "home_chat"})

PROPOSAL_STATUSES = ("pending", "accepted", "partially_accepted", "discarded", "stale")


class TaskInputs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Legacy restricted tasks carry a prompt. Builder and learner tasks carry a message.
    prompt: str | None = Field(default=None, max_length=4000)
    message: str | None = Field(default=None, max_length=8000)
    course_id: UUID | None = None
    enrollment_id: UUID | None = None
    lesson_id: UUID | None = None
    block_id: UUID | None = None
    conversation_id: UUID | None = None
    block_ids: list[UUID] = Field(default_factory=list, max_length=20)
    # A lesson chat turn the flow started itself rather than the learner's own words: "adapt"
    # after a missed question, "start" to open a lesson.
    turn: Literal["adapt", "start"] | None = None
    action: Literal["improve", "simplify", "expand"] | None = None
    count: int | None = Field(default=None, ge=1, le=10)
    types: list[str] = Field(default_factory=list, max_length=10)


@dataclass(frozen=True)
class AgentPolicy:
    enabled: bool = False
    timeout_seconds: float = 40
    max_output_tokens: int = 2048
    max_input_chars: int = 24000
    max_total_tokens: int = 10000
    max_cost_usd: float = 0.10
    daily_tasks: int = 20

    @classmethod
    def from_environment(cls):
        return cls(enabled=os.environ.get("PLATFORM_AGENT_ENABLED", "").strip().lower() == "true")

    def require_available(self):
        if not self.enabled:
            raise PlatformError(
                "provider_unavailable",
                "AI assistance is not configured. Reading and practice remain available.",
            )

    def authorize_tool(self, name, task_type=None):
        # Fail closed. Without a task type nothing is allowed. A task type may call only the
        # tools on its allowlist in loop.PLATFORM_TOOL_ALLOWLIST.
        from mytutoros.platform.agent.loop import authorize_tool_call

        if task_type is not None and authorize_tool_call(task_type, name):
            return None
        raise PlatformError("forbidden", "Agent tools are disabled")

    def check_usage(self, usage, *, own_key=False):
        """Refuse a settled run that overspent the per-task platform budget.

        A run on the caller's own key (BYOK) is paid by them, so neither the token nor the cost
        ceiling applies; the loop's own per-run budget stays as the runaway guard. The usage
        record must still be well formed.
        """
        tokens, cost = usage.get("total_tokens"), usage.get("total_cost_usd")
        if (
            not isinstance(tokens, int)
            or isinstance(tokens, bool)
            or tokens < 0
            or not isinstance(cost, (int, float))
            or not math.isfinite(cost)
            or cost < 0
        ):
            raise PlatformError("validation_error", "Invalid usage accounting")
        if not own_key and (tokens > self.max_total_tokens or cost > self.max_cost_usd):
            raise PlatformError("rate_limited", "Agent budget exceeded")


def _valid_proposal(proposal):
    """Shape check only. Each op was already validated by ``apply_ops``."""
    if not isinstance(proposal, dict):
        return False
    if proposal.get("kind") == "create_course":
        from .creation import valid_create_proposal

        return set(proposal) <= {
            "id",
            "kind",
            "course_id",
            "base_revision",
            "ops",
            "course",
            "audience",
            "summary",
            "status",
            "created_at",
            "created_course_id",
        } and valid_create_proposal(proposal, PROPOSAL_STATUSES)
    allowed = {
        "id",
        "course_id",
        "base_revision",
        "ops",
        "summary",
        "status",
        "created_at",
        "accepted_indexes",
        "stale_index",
    }
    if not set(proposal) <= allowed:
        return False
    try:
        course_id = UUID(str(proposal["course_id"]))
    except (KeyError, TypeError, ValueError):
        return False
    if proposal.get("id") is not None:
        try:
            UUID(str(proposal["id"]))
        except (TypeError, ValueError):
            return False
    revision = proposal.get("base_revision")
    ops = proposal.get("ops")
    return (
        bool(course_id)
        and isinstance(revision, int)
        and not isinstance(revision, bool)
        and revision >= 1
        and isinstance(ops, list)
        and 1 <= len(ops) <= 200
        and all(isinstance(op, dict) and isinstance(op.get("op"), str) for op in ops)
        and proposal.get("status") in PROPOSAL_STATUSES
        and isinstance(proposal.get("summary", ""), str)
        and len(proposal.get("summary", "")) <= 2000
    )


def _valid_remembered(items):
    from mytutoros.platform.agent.memory_recorder import (
        MAX_REMEMBERED,
        MAX_TEXT,
        REMEMBER_CATEGORIES,
    )

    return (
        isinstance(items, list)
        and len(items) <= MAX_REMEMBERED
        and all(
            isinstance(item, dict)
            and set(item) == {"category", "text"}
            and item["category"] in REMEMBER_CATEGORIES
            and isinstance(item["text"], str)
            and 0 < len(item["text"]) <= MAX_TEXT
            for item in items
        )
    )


def validate_output(task_type, output):
    from mytutoros.platform.content.registry import validate_block

    if not isinstance(output, dict):
        raise PlatformError("validation_error", "Invalid assistant output")
    # The aggregate cap protects a single message-shaped output. A write task also
    # carries staged operations; they are already bounded by the tool-call budget
    # and per-op validation, so cap its text and proposal separately instead.
    if task_type not in WRITE_TASK_TYPES and len(json.dumps(output)) > 32000:
        raise PlatformError("validation_error", "Invalid assistant output")
    if task_type == "tutor":
        valid = (
            set(output) == {"text"}
            and isinstance(output["text"], str)
            and 0 < len(output["text"]) <= 16000
            and "<" not in output["text"]
        )
    elif task_type == "outline":
        valid = (
            set(output) == {"title", "lessons"}
            and isinstance(output["title"], str)
            and 0 < len(output["title"]) <= 200
            and isinstance(output["lessons"], list)
            and 1 <= len(output["lessons"]) <= 30
            and all(
                isinstance(x, str) and 0 < len(x) <= 200 and "<" not in x for x in output["lessons"]
            )
            and "<" not in output["title"]
        )
    elif task_type == "draft_blocks":
        valid = (
            set(output) == {"blocks"}
            and isinstance(output["blocks"], list)
            and 1 <= len(output["blocks"]) <= 20
        )
        if valid:
            try:
                if any(
                    x.get("type") not in {"heading", "rich_text", "callout"}
                    for x in output["blocks"]
                ):
                    raise ValueError("Assistant drafts use text-only blocks")
                output = {"blocks": [validate_block(x) for x in output["blocks"]]}
            except Exception as exc:
                raise PlatformError("validation_error", "Invalid draft blocks") from exc
    elif task_type in TOOL_TASK_TYPES:
        text = output.get("text")
        proposal = output.get("proposal")
        # Only the chats that hold the memory.remember tool stage memory.
        allowed = {"text", "proposal"} | (
            {"remembered"} if task_type in {"home_chat", "learner_chat"} else set()
        )
        valid = (
            set(output) <= allowed
            and isinstance(text, str)
            and len(text) <= 16000
            and "<" not in text
            and (proposal is None or _valid_proposal(proposal))
            and ("remembered" not in output or _valid_remembered(output["remembered"]))
        )
        # A write task may return an empty message when it staged a proposal.
        if valid and task_type in WRITE_TASK_TYPES:
            valid = bool(text) or proposal is not None
        elif valid:
            valid = 0 < len(text)
    else:
        valid = False
    if not valid:
        raise PlatformError("validation_error", "Invalid assistant output")
    return output
