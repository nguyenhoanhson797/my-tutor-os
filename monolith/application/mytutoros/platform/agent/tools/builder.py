"""Builder and read-only tools for the platform agent loop.

Every tool receives ``_actor`` and ``course_id`` from ``loop.bind_arguments``;
model-supplied copies are stripped before dispatch. Propose tools validate each
operation against the proposal's base revision plus the ops already staged, and
only append to an in-memory recorder. They never write the draft.
"""

from __future__ import annotations

import json
import re
from typing import Any
from uuid import UUID, uuid4

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult
from mytutoros.platform.errors import PlatformError

from ..loop import reachable_tools
from ..proposals import ProposalRecorder, ProposalRejected
from .a2ui_tools import A2UI_TOOL_NAMES, SurfaceRenderTool
from .creation_tools import CreateCourseTool
from .navigation_tools import AppOpenTool

QUIZ_TYPES = (
    "quiz.single_choice",
    "quiz.multiple_choice",
    "quiz.true_false",
    "quiz.fill_blank",
)
# The built-in cap when no run limit is supplied; `run_limits` is the source of truth.
MAX_QUIZ_BLOCKS = 10


def _definition(name, description, properties=None, required=None):
    schema = {
        "type": "object",
        "properties": properties or {},
        "required": required or [],
        "additionalProperties": False,
    }
    return ToolDefinition(name=name, description=description, raw_parameters=schema)


def _string(description, *, nullable=False):
    return {"type": ["string", "null"] if nullable else "string", "description": description}


def _integer(description, *, nullable=False, minimum=None, maximum=None):
    value = {"type": ["integer", "null"] if nullable else "integer", "description": description}
    if minimum is not None:
        value["minimum"] = minimum
    if maximum is not None:
        value["maximum"] = maximum
    return value


def _object(description):
    return {"type": "object", "description": description}


def _array(description, items):
    return {"type": "array", "description": description, "items": items}


def _modules(context):
    course = context.get("course")
    if isinstance(course, dict) and isinstance(course.get("modules"), list):
        return course["modules"]
    return []


def _find_module(context, module_id):
    for module in _modules(context):
        if str(module.get("id")) == str(module_id):
            return module
    return None


def _find_lesson(context, lesson_id):
    lesson = context.get("lesson")
    if isinstance(lesson, dict) and (not lesson_id or str(lesson.get("id")) == str(lesson_id)):
        return lesson
    for module in _modules(context):
        for item in module.get("lessons") or []:
            if str(item.get("id")) == str(lesson_id):
                return item
    for item in context.get("lessons") or []:
        if str(item.get("id")) == str(lesson_id):
            return item
    return None


def _find_block(context, block_id):
    for module in _modules(context):
        for lesson in module.get("lessons") or []:
            for block in lesson.get("blocks") or []:
                if str(block.get("id")) == str(block_id):
                    return module, lesson, block
    lesson = context.get("lesson")
    if isinstance(lesson, dict):
        for block in lesson.get("blocks") or []:
            if str(block.get("id")) == str(block_id):
                return None, lesson, block
    return None


def _outline(context):
    course = context.get("course") if isinstance(context.get("course"), dict) else None
    if course is not None:
        return {
            "course_id": course.get("id"),
            "title": course.get("title"),
            "revision": course.get("revision"),
            "modules": [
                {
                    "id": module.get("id"),
                    "title": module.get("title"),
                    "lessons": [
                        {"id": lesson.get("id"), "title": lesson.get("title")}
                        for lesson in module.get("lessons") or []
                    ],
                }
                for module in course.get("modules") or []
            ],
        }
    lesson = context.get("lesson")
    if isinstance(lesson, dict):
        return {
            "title": context.get("course_title"),
            "lessons": [{"id": lesson.get("id"), "title": lesson.get("title")}],
        }
    return {
        "enrollments": [
            {
                "enrollment_id": item.get("enrollment_id"),
                "course_id": item.get("course_id"),
                "title": item.get("title") or item.get("course_title"),
                "lessons": item.get("lessons") or _home_enrollment_lessons(item),
            }
            for item in context.get("enrollments") or []
        ]
    }


def _home_enrollment_lessons(item):
    """A home enrollment names only its current lesson, so that is the one the outline lists."""
    if not item.get("current_lesson_id"):
        return []
    return [{"id": item["current_lesson_id"], "title": item.get("current_lesson_title")}]


def _uuid(value):
    return str(UUID(str(value)))


def _index(value, fallback):
    if value is None:
        return fallback
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError("index must be a non-negative integer")
    return value


class _ContextTool(BaseTool):
    def __init__(self, context):
        self.context = context or {}

    def _course_id(self, kwargs):
        value = kwargs.get("course_id")
        if not value:
            raise ValueError("No course is bound to this task")
        return str(value)


class OutlineReadTool(_ContextTool):
    def get_definition(self):
        return _definition(
            "outline.read",
            "Read the course outline: module and lesson ids and titles.",
        )

    async def execute(self, **kwargs):
        return ToolResult(
            content=json.dumps(_outline(self.context), ensure_ascii=False, default=str)
        )


class LessonReadTool(_ContextTool):
    def get_definition(self):
        return _definition(
            "lesson.read",
            "Read one lesson with its blocks. Pass a lesson id from the outline.",
            {"lesson_id": _string("Lesson id")},
            ["lesson_id"],
        )

    async def execute(self, **kwargs):
        lesson = _find_lesson(self.context, kwargs.get("lesson_id"))
        if lesson is None:
            return ToolResult(content="Lesson not found in the supplied outline.", success=False)
        return ToolResult(content=json.dumps(lesson, ensure_ascii=False, default=str))


class LessonSearchTool(_ContextTool):
    """Search the lesson this turn may read, or the whole course, and return bounded, cited snippets.

    The lesson is already authorized and already in the context, so lesson scope is not a second
    read path: it is how a long lesson is used without pasting all of it into the prompt. Course
    scope goes through the server-side callable the worker injects, which resolves the releases
    this actor may read and queries the Postgres index. Answers and explanations are never
    searchable in either scope: the index is built from the learner-view snapshot, and a teach
    turn must not be handed them.
    """

    NON_SEARCHABLE_KEYS = frozenset(
        {
            "answer",
            "answers",
            "answer_key",
            "correct",
            "correct_answer",
            "explanation",
            "solution",
            "rubric",
            # Block metadata is returned next to the snippet, not searched as if it were prose.
            "id",
            "type",
            "kind",
            "order",
            "position",
        }
    )
    SNIPPET_CHARS = 200
    MAX_MATCHES = 5

    def __init__(self, context, course_search=None):
        super().__init__(context)
        self.course_search = course_search

    def get_definition(self):
        return _definition(
            "lesson.search",
            "Search the current lesson's text, or the whole course with scope=course. Returns "
            "matching blocks with their ids and a short snippet, so you can quote or point at the "
            "right part. Use it when the text is long or you need an exact passage.",
            {
                "query": _string("Words to find"),
                "limit": _integer("How many blocks to return", minimum=1, maximum=5),
                "scope": {
                    "type": "string",
                    "enum": ["lesson", "course"],
                    "description": "lesson (default) searches this lesson; course searches the "
                    "whole course and cites lesson and block ids",
                },
            },
            ["query"],
        )

    async def execute(self, **kwargs):
        query = str(kwargs.get("query") or "").strip()
        if not query:
            return ToolResult(content="query is required.", success=False)
        scope = str(kwargs.get("scope") or "lesson").strip().lower()
        if scope == "course":
            return self._course(query, kwargs.get("limit"))
        # Only the lesson of this turn. A model-supplied lesson_id is ignored on purpose: the
        # schema does not offer one, and a text-protocol call can still put it in the arguments,
        # so the tool must not let it point at another lesson that happens to be in the outline.
        lesson = self.context.get("lesson")
        if not isinstance(lesson, dict) or not lesson.get("blocks"):
            return ToolResult(
                content="No lesson is available to search in this turn.", success=False
            )
        try:
            limit = int(kwargs.get("limit") or 3)
        except (TypeError, ValueError):
            limit = 3
        limit = max(1, min(self.MAX_MATCHES, limit))
        matches = _search_lesson(lesson, query, limit, self)
        if not matches:
            return ToolResult(
                content=f"No block in this lesson mentions {query!r}. Tell the learner it is not "
                "in the lesson rather than guessing."
            )
        return ToolResult(
            content=json.dumps(
                {"lesson_id": lesson.get("id"), "query": query, "matches": matches},
                ensure_ascii=False,
            )
        )

    def _course(self, query, limit):
        if self.course_search is None:
            return ToolResult(content="Course search is not available in this turn.", success=False)
        try:
            count = int(limit or 3)
        except (TypeError, ValueError):
            count = 3
        count = max(1, min(self.MAX_MATCHES, count))
        try:
            matches = self.course_search(query, count)
        except PlatformError as error:
            if error.code == "not_indexed":
                # Missing index is not evidence the course lacks the fact. Say so, and let the
                # turn fall back to the lesson it can already see.
                return ToolResult(
                    content=(
                        "This course has no search index yet, so course-wide search cannot "
                        "confirm anything. Answer from the lesson you can see, and say the "
                        "course-wide index is not ready; never say the fact is not in the course."
                    ),
                    success=False,
                )
            return ToolResult(content="Course search is unavailable right now.", success=False)
        except Exception:
            # A failed query is a refusal, never a crash and never a partial answer.
            return ToolResult(content="Course search is unavailable right now.", success=False)
        if not matches:
            return ToolResult(
                content=f"No block in this course mentions {query!r}. Tell the learner it is not "
                "in the course rather than guessing."
            )
        return ToolResult(
            content=json.dumps({"query": query, "matches": matches}, ensure_ascii=False)
        )


def _searchable_text(value, tool):
    """Every string under a block, minus the keys a teach turn must never surface."""
    if isinstance(value, dict):
        parts = [
            _searchable_text(item, tool)
            for key, item in value.items()
            if str(key).strip().lower() not in tool.NON_SEARCHABLE_KEYS
        ]
        return " ".join(part for part in parts if part)
    if isinstance(value, (list, tuple)):
        return " ".join(_searchable_text(item, tool) for item in value)
    if isinstance(value, str):
        return value
    return "" if value is None else str(value)


def _search_lesson(lesson, query, limit, tool):
    tokens = [token for token in re.split(r"\W+", query.lower()) if len(token) >= 2][:8]
    if not tokens:
        tokens = [query.lower()]
    ranked = []
    for block in lesson.get("blocks") or []:
        if not isinstance(block, dict):
            continue
        text = _searchable_text(block, tool)
        lowered = text.lower()
        hits = sum(lowered.count(token) for token in tokens)
        if not hits:
            continue
        first = min(
            (lowered.find(token) for token in tokens if lowered.find(token) >= 0), default=0
        )
        ranked.append((-hits, first, block, text))
    ranked.sort(key=lambda row: (row[0], row[1]))
    matches = []
    for _, first, block, text in ranked[:limit]:
        start = max(0, first - tool.SNIPPET_CHARS // 3)
        snippet = " ".join(text[start : start + tool.SNIPPET_CHARS].split())
        matches.append(
            {
                "block_id": block.get("id"),
                "block_type": block.get("type") or block.get("kind"),
                "snippet": snippet,
            }
        )
    return matches


class _ProposeTool(BaseTool):
    def __init__(self, recorder: ProposalRecorder | None):
        self.recorder = recorder

    def _prepare(self, kwargs):
        if self.recorder is None:
            raise ValueError("No proposal is open for this task")
        course_id = kwargs.get("course_id")
        if not course_id or str(course_id) != str(self.recorder.course_id):
            raise ValueError("The bound course does not match this proposal")
        return self.recorder

    def _reject(self, error):
        return ToolResult(
            content=(
                f"Change rejected ({error.code}). Fix the operation and try again; "
                "nothing was changed."
            ),
            success=False,
        )


class AddModuleTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.add_module",
            "Propose adding a module. The person must accept it before it is applied.",
            {
                "module": _object("Module: {title, difficulty?, lessons?}"),
                "index": _integer("Position among modules", nullable=True),
            },
            ["module"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            module = dict(kwargs.get("module") or {})
            index = _index(kwargs.get("index"), len(_modules(recorder.content)))
            module.setdefault("id", str(uuid4()))
            module.setdefault("position", index)
            module.setdefault("title", "Untitled module")
            module.setdefault("lessons", [])
            op = {"op": "add_module", "module": module, "index": index}
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class AddLessonTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.add_lesson",
            "Propose adding a lesson to a module.",
            {
                "module_id": _string("Target module id"),
                "lesson": _object("Lesson: {title, blocks?, difficulty?, topics?}"),
                "index": _integer("Position among lessons", nullable=True),
            },
            ["module_id", "lesson"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            module_id = _uuid(kwargs.get("module_id"))
            module = _find_module({"course": recorder.content}, module_id)
            if module is None:
                return ToolResult(content="Module not found.", success=False)
            lesson = dict(kwargs.get("lesson") or {})
            index = _index(kwargs.get("index"), len(module.get("lessons") or []))
            lesson.setdefault("id", str(uuid4()))
            lesson.setdefault("position", index)
            lesson.setdefault("title", "Untitled lesson")
            lesson.setdefault("blocks", [])
            op = {
                "op": "add_lesson",
                "module_id": module_id,
                "lesson": lesson,
                "index": index,
            }
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class AddBlockTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.add_block",
            "Propose adding a block to a lesson.",
            {
                "lesson_id": _string("Target lesson id"),
                "block": _object("Block: {type, data, visibility?}"),
                "index": _integer("Position among blocks", nullable=True),
            },
            ["lesson_id", "block"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            lesson_id = _uuid(kwargs.get("lesson_id"))
            lesson = _find_lesson({"course": recorder.content}, lesson_id)
            if lesson is None:
                return ToolResult(content="Lesson not found.", success=False)
            block = dict(kwargs.get("block") or {})
            index = _index(kwargs.get("index"), len(lesson.get("blocks") or []))
            block.setdefault("id", str(uuid4()))
            block.setdefault("schemaVersion", 1)
            op = {
                "op": "add_block",
                "lesson_id": lesson_id,
                "block": block,
                "index": index,
            }
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class UpdateBlockTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.update_block",
            "Propose replacing one block's fields. Read the block first.",
            {
                "block_id": _string("Block id"),
                "block": _object("Fields to replace: {type?, data?, visibility?}"),
            },
            ["block_id", "block"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            block_id = _uuid(kwargs.get("block_id"))
            found = _find_block({"course": recorder.content}, block_id)
            if found is None:
                return ToolResult(content="Block not found.", success=False)
            _, _, existing = found
            patch = dict(kwargs.get("block") or {})
            merged = {**existing, **patch, "id": str(existing["id"])}
            if isinstance(existing.get("data"), dict) and isinstance(patch.get("data"), dict):
                # Nested data merges, so a model can change one field without
                # dropping the answer key or other untouched data.
                merged["data"] = {**existing["data"], **patch["data"]}
            op = {"op": "update_block", "id": block_id, "block": merged}
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class MoveTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.move",
            "Propose moving a module, lesson or block.",
            {
                "kind": {
                    "type": "string",
                    "enum": ["module", "lesson", "block"],
                    "description": "What to move",
                },
                "id": _string("Id of the item to move"),
                "target_id": _string(
                    "Parent id: module id for a lesson, lesson id for a block", nullable=True
                ),
                "index": _integer("New position", minimum=0),
            },
            ["kind", "id", "index"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            kind = kwargs.get("kind")
            item_id = _uuid(kwargs.get("id"))
            index = _index(kwargs.get("index"), 0)
            if kind == "module":
                op = {"op": "move_module", "id": item_id, "index": index}
            elif kind == "lesson":
                op = {
                    "op": "move_lesson",
                    "id": item_id,
                    "module_id": _uuid(kwargs.get("target_id")),
                    "index": index,
                }
            elif kind == "block":
                op = {
                    "op": "move_block",
                    "id": item_id,
                    "lesson_id": _uuid(kwargs.get("target_id")),
                    "index": index,
                }
            else:
                raise ValueError("kind must be module, lesson or block")
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class RemoveTool(_ProposeTool):
    def get_definition(self):
        return _definition(
            "propose.remove",
            "Propose removing a module, lesson or block.",
            {
                "kind": {
                    "type": "string",
                    "enum": ["module", "lesson", "block"],
                    "description": "What to remove",
                },
                "id": _string("Id of the item to remove"),
            },
            ["kind", "id"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            kind = kwargs.get("kind")
            if kind not in {"module", "lesson", "block"}:
                raise ValueError("kind must be module, lesson or block")
            op = {"op": f"remove_{kind}", "id": _uuid(kwargs.get("id"))}
            position = recorder.propose(op)
        except ProposalRejected as error:
            return self._reject(error)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(content=json.dumps({"proposed": True, "index": position}))


class QuizGenerateTool(_ContextTool):
    def __init__(self, context, complete=None, usage=None, max_quiz_blocks=None):
        super().__init__(context)
        self.complete = complete
        self.usage = usage
        # One table, one number: the run's resolved cap, else the built-in default for this tool.
        self.max_quiz_blocks = int(max_quiz_blocks or MAX_QUIZ_BLOCKS)

    def get_definition(self):
        return _definition(
            "quiz.generate",
            "Generate validated quiz blocks for a lesson. Returns blocks only; "
            "propose them with propose.add_block.",
            {
                "lesson_id": _string("Lesson id"),
                "count": _integer("How many questions", minimum=1, maximum=self.max_quiz_blocks),
                "types": _array(
                    "Quiz block types to use",
                    {"type": "string", "enum": list(QUIZ_TYPES)},
                ),
            },
            ["lesson_id"],
        )

    async def execute(self, **kwargs):
        if self.complete is None:
            return ToolResult(
                content="Quiz generation is not configured for this deployment.",
                success=False,
            )
        lesson = _find_lesson(self.context, kwargs.get("lesson_id"))
        if lesson is None:
            return ToolResult(content="Lesson not found.", success=False)
        count = kwargs.get("count") or 5
        if (
            isinstance(count, bool)
            or not isinstance(count, int)
            or not 1 <= count <= self.max_quiz_blocks
        ):
            return ToolResult(
                content=f"count must be between 1 and {self.max_quiz_blocks}.", success=False
            )
        types = [kind for kind in kwargs.get("types") or [] if kind in QUIZ_TYPES]
        types = types or list(QUIZ_TYPES)
        system = (
            "You write quiz questions. Return only JSON: "
            '{"blocks":[{"id":"uuid","type":"quiz.single_choice","schemaVersion":1,'
            '"data":{...}}]}. Use only these types: ' + ", ".join(types) + "."
        )
        prompt = json.dumps(
            {"count": count, "types": types, "lesson": lesson},
            ensure_ascii=False,
            default=str,
        )[:12000]
        try:
            text = await self.complete(prompt, system)
        except Exception:
            return ToolResult(
                content="The quiz model could not complete the request.", success=False
            )
        if self.usage is not None:
            self.usage.add_estimated(input_chars=len(prompt) + len(system), output_chars=len(text))
        blocks = _parse_blocks(text)
        if blocks is None:
            return ToolResult(content="The quiz model returned an invalid response.", success=False)
        from mytutoros.platform.content.registry import validate_block

        kept, dropped = [], 0
        for block in blocks[: self.max_quiz_blocks]:
            if not isinstance(block, dict):
                dropped += 1
                continue
            candidate = dict(block)
            candidate.setdefault("id", str(uuid4()))
            candidate.setdefault("schemaVersion", 1)
            if candidate.get("type") not in types:
                dropped += 1
                continue
            try:
                kept.append(validate_block(candidate))
            except Exception:
                dropped += 1
        return ToolResult(
            content=json.dumps(
                {"blocks": kept, "dropped": dropped},
                ensure_ascii=False,
                default=str,
            )
        )


class MemoryRememberTool(BaseTool):
    """Stage something the learner just said about themselves. Nothing is saved here."""

    def __init__(self, recorder):
        self.recorder = recorder

    def get_definition(self):
        return _definition(
            "memory.remember",
            "Remember a preference, background fact or goal the learner stated outright in "
            "this message. Quote their own words. Do not use it for guesses or for what "
            "happened in a quiz.",
            {
                "category": {
                    "type": "string",
                    "enum": ["profile", "preferences", "scope"],
                    "description": "profile: who they are. preferences: how they like to "
                    "learn. scope: what they want to learn and why.",
                },
                "text": _string("The fact in a short sentence, in the learner's voice"),
                "quote": _string("The learner's exact words from this message that state it"),
            },
            ["category", "text", "quote"],
        )

    async def execute(self, **kwargs):
        if self.recorder is None:
            return ToolResult(content="Not saved: memory is not available here.", success=False)
        try:
            self.recorder.stage(kwargs.get("category"), kwargs.get("text"), kwargs.get("quote"))
        except ValueError as error:
            return ToolResult(content=f"Not saved: {error}", success=False)
        return ToolResult(content="Noted. It is saved to the learner's memory after this reply.")


def _parse_blocks(text):
    if not isinstance(text, str):
        return None
    body = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.I | re.S)
    try:
        value = json.loads(body)
    except ValueError:
        match = re.search(r"\{.*\}", body, re.S)
        if not match:
            return None
        try:
            value = json.loads(match.group(0))
        except ValueError:
            return None
    if isinstance(value, dict):
        value = value.get("blocks")
    return value if isinstance(value, list) else None


class AskUserTool(_ContextTool):
    def __init__(self, context, emit=None):
        super().__init__(context)
        self.emit = emit

    def get_definition(self):
        return _definition(
            "ask_user",
            "Ask the creator one question. Then FINISH your turn with the question; "
            "do not call more tools. Their answer starts a new turn.",
            {
                "question": _string("Question text"),
                "options": _array("Optional short answers", {"type": "string"}),
            },
            ["question"],
        )

    async def execute(self, **kwargs):
        question = str(kwargs.get("question") or "").strip()
        if not question:
            return ToolResult(content="question is required.", success=False)
        options = [
            str(option)[:200] for option in (kwargs.get("options") or []) if str(option).strip()
        ][:5]
        if self.emit is not None:
            self.emit("ask_user", {"question": question[:2000], "options": options})
        return ToolResult(content="Question shown to the user. FINISH now; wait for their answer.")


_TOOL_CLASSES = {
    "outline.read": OutlineReadTool,
    "lesson.read": LessonReadTool,
    "lesson.search": LessonSearchTool,
    "propose.create_course": CreateCourseTool,
    "propose.add_module": AddModuleTool,
    "propose.add_lesson": AddLessonTool,
    "propose.add_block": AddBlockTool,
    "propose.update_block": UpdateBlockTool,
    "propose.move": MoveTool,
    "propose.remove": RemoveTool,
    "quiz.generate": QuizGenerateTool,
    "ask_user": AskUserTool,
    "memory.remember": MemoryRememberTool,
    "ui.render": SurfaceRenderTool,
}


def _learner_tool_classes():
    """The learner tools, imported here so the tools package does not load the services early."""
    from .learner import (
        CoursesAvailableTool,
        CourseStartTool,
        PlanTodayTool,
        PracticeNextTool,
        ProgressMarkTool,
        ProgressReadTool,
        QuizCheckTool,
        QuizGradeTool,
        QuizPresentTool,
    )

    return {
        "progress.read": ProgressReadTool,
        "plan.today": PlanTodayTool,
        "quiz.check": QuizCheckTool,
        "practice.next": PracticeNextTool,
        "progress.mark": ProgressMarkTool,
        "courses.available": CoursesAvailableTool,
        "course.start": CourseStartTool,
        # The chat quiz card and the answers it sends back. Both emit their card on the task
        # stream, which is why the constructor branch in ``build_agent_tools`` passes ``emit``.
        "quiz.present": QuizPresentTool,
        "quiz.grade": QuizGradeTool,
    }


def build_agent_tools(
    task_type: str,
    *,
    context: dict | None = None,
    recorder: ProposalRecorder | None = None,
    complete: Any = None,
    emit: Any = None,
    usage: Any = None,
    memory_recorder: Any = None,
    course_search: Any = None,
    learner_access: Any = None,
    creation_recorder: Any = None,
    max_quiz_blocks: int | None = None,
    path_recorder: Any = None,
    path_access: Any = None,
    app_access: Any = None,
    navigations: Any = None,
    a2ui_enabled: bool = False,
) -> list[BaseTool]:
    """Build only the tools on the task type's allowlist.

    The scoped registry filters again at dispatch, so an overlay can never expose a
    tool this function did not build or the allowlist did not name.

    ``a2ui_enabled`` (``PLATFORM_AGENT_A2UI_ENABLED``) is off by default: without it the
    surface tool is granted by the allowlist but never mounted, so a learner turn is unchanged.
    """
    from .metadata_tools import TOOL_CLASSES as METADATA_TOOLS
    from .path_tools import TOOL_CLASSES as PATH_TOOLS

    allowed = reachable_tools(task_type)
    if not a2ui_enabled:
        allowed = allowed - A2UI_TOOL_NAMES
    turn = context if isinstance(context, dict) else {}
    learner = _learner_tool_classes()
    factories = {**_TOOL_CLASSES, **METADATA_TOOLS, **learner}
    tools: list[BaseTool] = []
    for name in sorted(allowed):
        if name in PATH_TOOLS:
            path_class, uses = PATH_TOOLS[name]
            tools.append(path_class(path_access if uses == "access" else path_recorder))
            continue
        if name == "app.open":
            tools.append(AppOpenTool(app_access, emit=emit, recorder=navigations))
            continue
        factory = factories.get(name)
        if factory is None:
            continue
        if name == "quiz.generate":
            tools.append(
                factory(
                    context,
                    complete=complete,
                    usage=usage,
                    max_quiz_blocks=max_quiz_blocks,
                )
            )
        elif name == "ask_user":
            tools.append(factory(context, emit=emit))
        elif name == "ui.render":
            tools.append(
                factory(
                    surface_id=turn.get("surface_id"),
                    source_hosts=turn.get("source_hosts") or (),
                    asset_ids=turn.get("asset_ids") or (),
                    lesson_ids=turn.get("lesson_ids") or (),
                )
            )
        elif name == "propose.create_course":
            tools.append(factory(creation_recorder))
        elif name.startswith("propose."):
            tools.append(factory(recorder))
        elif name == "memory.remember":
            tools.append(factory(memory_recorder))
        elif name == "lesson.search":
            tools.append(factory(context, course_search=course_search))
        elif name in learner:
            if name in ("quiz.present", "quiz.grade"):
                # Both quiz tools emit their card on the task stream, like app.open's navigate.
                tools.append(factory(context, learner_access, emit=emit))
            else:
                tools.append(factory(context, learner_access))
        else:
            tools.append(factory(context))
    return tools


__all__ = ["build_agent_tools"]
