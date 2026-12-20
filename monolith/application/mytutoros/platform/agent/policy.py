from dataclasses import dataclass
import json
import math
import os
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.errors import PlatformError

from . import run_limits
from .navigation import valid_navigations
from .preview import valid_preview
from .quiz_turns import QUIZ_KEY, RESULTS_KEY, valid_quiz, valid_quiz_results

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


class ConversationModel(BaseModel):
    """A per-conversation model choice: one of the caller's own profiles and one of its models.

    Validated against the caller's own registry when the run resolves its credential; an absent or
    unowned choice falls back to the saved default rather than failing the turn.
    """

    model_config = ConfigDict(extra="forbid")

    profile_id: str = Field(min_length=1, max_length=64)
    model_id: str = Field(min_length=1, max_length=200)
    reasoning_effort: str | None = Field(default=None, max_length=20)


#: The most answers one quiz-card submission may carry. This matches ``loop.MAX_QUIZ_ANSWERS``
#: (the prompt builder's own slice); it lives here because ``loop`` imports this module, so
#: importing ``loop`` from here would be a cycle.
MAX_QUIZ_ANSWERS = 8
QUIZ_ID_MAX_CHARS = 128
QUIZ_QUESTION_ID_MAX_CHARS = 128
QUIZ_CHOICE_ID_MAX_CHARS = 128
QUIZ_ANSWER_TEXT_MAX_CHARS = 2000


class QuizAnswerInput(BaseModel):
    """One answer in a quiz-card submission (``QuizAnswers.answers[]`` on the wire)."""

    model_config = ConfigDict(extra="forbid")

    question_id: str = Field(min_length=1, max_length=QUIZ_QUESTION_ID_MAX_CHARS)
    choice_id: str | None = Field(default=None, max_length=QUIZ_CHOICE_ID_MAX_CHARS)
    text: str | None = Field(default=None, max_length=QUIZ_ANSWER_TEXT_MAX_CHARS)


class QuizAnswersInput(BaseModel):
    """The structured quiz-card submission the web card sends as ``inputs.user_turn``."""

    model_config = ConfigDict(extra="forbid")

    type: Literal["quiz_answers"]
    quiz_id: str = Field(min_length=1, max_length=QUIZ_ID_MAX_CHARS)
    answers: list[QuizAnswerInput] = Field(max_length=MAX_QUIZ_ANSWERS)


class TaskInputs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # The size caps here are the safety rails; the smaller, configurable limit is enforced in
    # ``tasks.start_task`` against the resolved limits, so a workspace can allow a long paste.
    prompt: str | None = Field(
        default=None, max_length=run_limits.SPECS["prompt_max_chars"].ceiling
    )
    message: str | None = Field(
        default=None, max_length=run_limits.SPECS["message_max_chars"].ceiling
    )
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
    count: int | None = Field(default=None, ge=1, le=run_limits.SPECS["max_quiz_blocks"].ceiling)
    types: list[str] = Field(default_factory=list, max_length=10)
    # The conversation's own model choice (see ``ConversationModel``); absent means the saved default.
    conversation_model: ConversationModel | None = None
    # A quiz card's structured answers, sent beside the plain-text summary in ``message``.
    # ``loop._user_message`` reads this and appends the exact answers for ``quiz.grade``.
    user_turn: QuizAnswersInput | None = None


@dataclass(frozen=True)
class AgentPolicy:
    enabled: bool = False
    # Every number here comes from ``run_limits.SPECS`` so a deployment default and a saved limit
    # cannot disagree. A run builds its own policy from its resolved limits (``Limits.as_policy``).
    timeout_seconds: float = run_limits.SPECS["task_timeout_seconds"].default
    max_output_tokens: int = run_limits.SPECS["max_output_tokens"].default
    max_input_chars: int = run_limits.SPECS["max_input_chars"].default
    max_total_tokens: int = run_limits.SPECS["max_total_tokens"].default
    max_cost_usd: float = run_limits.SPECS["max_cost_usd"].default
    # The allowance a deployment without a saved row uses; the rail lives in ``run_limits``.
    daily_tasks: int = run_limits.DAILY_TASKS_DEFAULT
    # How many facts one reply may stage; the rail lives in ``run_limits``.
    max_remembered: int = run_limits.SPECS["max_remembered"].default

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
    if proposal.get("kind") in {"create_course", "path"}:
        from .creation import valid_rowless_proposal

        return valid_rowless_proposal(proposal, PROPOSAL_STATUSES)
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
        "preview",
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
        and valid_preview(proposal.get("preview"))
    )


def _valid_remembered(items, max_remembered=run_limits.SPECS["max_remembered"].default):
    from mytutoros.platform.agent.memory_recorder import MAX_TEXT, REMEMBER_CATEGORIES

    return (
        isinstance(items, list)
        and len(items) <= max_remembered
        and all(
            isinstance(item, dict)
            and set(item) == {"category", "text"}
            and item["category"] in REMEMBER_CATEGORIES
            and isinstance(item["text"], str)
            and 0 < len(item["text"]) <= MAX_TEXT
            for item in items
        )
    )


def _valid_ask_user(question):
    """A stored question card: one question and at most five short options.

    The shape is what ``AskUserTool`` emits, kept narrow so a turn cannot store markup or an
    unbounded list under a key the thread read will hand straight back to a client.
    """
    return (
        isinstance(question, dict)
        and set(question) == {"question", "options"}
        and isinstance(question["question"], str)
        and 0 < len(question["question"]) <= 2000
        and "<" not in question["question"]
        and isinstance(question["options"], list)
        and len(question["options"]) <= 5
        and all(
            isinstance(option, str) and 0 < len(option) <= 200 and "<" not in option
            for option in question["options"]
        )
    )


def _valid_ui(surface):
    """A stored A2UI surface: exactly the validator's bounded shape, nothing wider.

    The catalog itself is checked again when the turn is read (``mytutoros.platform.agent.
    surfaces``, P2); here the point is that no writer can store more than a reader will accept.
    """
    from mytutoros.platform.agent.surfaces import bounded_surface

    return bounded_surface(surface) is not None


def validate_output(
    task_type,
    output,
    *,
    max_remembered=run_limits.SPECS["max_remembered"].default,
):
    from mytutoros.platform.content.registry import validate_block

    if not isinstance(output, dict):
        raise PlatformError("validation_error", "Invalid assistant output")
    # The aggregate cap protects a single message-shaped output. A write task also
    # carries staged operations; they are already bounded by the tool-call budget
    # and per-op validation, so cap its text and proposal separately instead.
    # A surface turn is not exempt: text and surface are one message, and the cap counts it.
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
        # Only the chats that hold the memory.remember tool stage memory; only the home chat
        # holds app.open, so only it stores navigations.
        allowed = {"text", "proposal"} | (
            {"remembered"} if task_type in {"home_chat", "learner_chat"} else set()
        )
        # ``ask_user`` belongs to the build mode, which a chat can switch into, so any tool task
        # may hold the question it asked: the turn stores what the tool emitted, and a reload
        # draws the card from it.
        allowed |= {"ask_user"}
        # ``ui`` is one validated A2UI surface, stored under the same rule: the writer is the
        # surface tool, and a reload re-checks it against the catalog. The field exists only
        # while the tool exists; with the flag off it is not an allowed key.
        from mytutoros.platform.agent.surfaces import a2ui_enabled

        surface_enabled = a2ui_enabled()
        if surface_enabled:
            allowed |= {"ui"}
        if task_type == "home_chat":
            allowed |= {"navigations"}
        # The quiz card a turn presented and the verdicts it gave. Only the chats that hold the quiz
        # tools store them; the card is stored on the turn that presented it, the verdicts on the
        # turn that graded it, so the lesson thread read draws both without replaying the log.
        if task_type in {"home_chat", "learner_chat"}:
            allowed |= {QUIZ_KEY, RESULTS_KEY}
        valid = (
            set(output) <= allowed
            and isinstance(text, str)
            and len(text) <= 16000
            and "<" not in text
            and (proposal is None or _valid_proposal(proposal))
            and (
                "remembered" not in output
                or _valid_remembered(output["remembered"], max_remembered)
            )
            and ("navigations" not in output or valid_navigations(output["navigations"]))
            and ("ask_user" not in output or _valid_ask_user(output["ask_user"]))
            and ("ui" not in output or _valid_ui(output["ui"]))
            and (QUIZ_KEY not in output or valid_quiz(output[QUIZ_KEY]))
            and (RESULTS_KEY not in output or valid_quiz_results(output[RESULTS_KEY]))
        )
        # A write task may return an empty message when it staged a proposal.
        if valid and task_type in WRITE_TASK_TYPES:
            valid = bool(text) or proposal is not None or "ask_user" in output or "ui" in output
        elif valid:
            # A turn that asks a question may have no answer text of its own; the card is the
            # turn's content. A surface-only turn is the same: the surface is what it rendered.
            # A quiz card, or the verdicts a turn gave, is the same.
            valid = (
                0 < len(text)
                or "ask_user" in output
                or "ui" in output
                or QUIZ_KEY in output
                or RESULTS_KEY in output
            )
    else:
        valid = False
    if not valid:
        raise PlatformError("validation_error", "Invalid assistant output")
    return output
