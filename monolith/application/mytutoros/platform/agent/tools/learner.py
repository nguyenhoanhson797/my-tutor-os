"""The learner tools: progress, a today plan, one graded answer, practice, and one recorded step.

Each tool is bound to the actor of the *task row* by the loop, and to a server-side access callable
the worker injects, exactly like ``lesson.search``'s course search. The callable opens the
worker's own short transaction, rebuilds the actor from the task row and calls the matching
function in :mod:`.learner_service`; a model-supplied id can therefore only name a row the actor
already owns.

``quiz.check`` is the only tool that sees a quiz key, and it does so inside one server-side call:
its result is the two fields grading already gives a learner, ``correct`` and fixed feedback. No
branch of this module copies an option, a key or an explanation into a tool result, an error message
or a log line - the fixed strings below are the whole vocabulary of its failures.
"""

from __future__ import annotations

import json

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult
from mytutoros.platform.errors import PlatformError

UNAVAILABLE = "This is not available in this turn."

# Fixed answers, chosen so a failed check never repeats any part of the submission or the key.
NOT_FOUND = "That is not available to this learner."
INVALID_SUBMISSION = "That answer was not accepted. Send exactly one value for this question."
GRADING_UNAVAILABLE = "That answer could not be checked right now."
MARK_REFUSED = "That step was not recorded."
START_REFUSED = "That course could not be started."


def _definition(name, description, properties=None, required=None):
    return ToolDefinition(
        name=name,
        description=description,
        raw_parameters={
            "type": "object",
            "properties": properties or {},
            "required": required or [],
            "additionalProperties": False,
        },
    )


def _string(description):
    return {"type": "string", "description": description}


class _LearnerTool(BaseTool):
    """Shared plumbing: the turn's context and the injected access callable."""

    def __init__(self, context, access=None):
        self.context = context or {}
        self.access = access

    def _call(self, method, **kwargs):
        if self.access is None:
            raise PlatformError("not_found", UNAVAILABLE)
        return self.access(method, **kwargs)

    def _enrollment_id(self, kwargs):
        """The tool argument, else the enrollment this thread is already scoped to."""
        value = kwargs.get("enrollment_id") or (self.context.get("progress") or {}).get("id")
        return str(value) if value else None

    def _lesson_id(self):
        lesson = self.context.get("lesson")
        return str(lesson["id"]) if isinstance(lesson, dict) and lesson.get("id") else None


class ProgressReadTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "progress.read",
            "Read this learner's own progress: which lessons are complete, the current lesson and "
            "the scores already stored. It never returns a quiz answer key.",
            {"enrollment_id": _string("Optional enrollment id; leave empty for all of theirs")},
        )

    async def execute(self, **kwargs):
        try:
            data = self._call("read_progress", enrollment_id=self._enrollment_id(kwargs))
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            return ToolResult(content="Progress is unavailable right now.", success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class PlanTodayTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "plan.today",
            "Build a short ordered plan for today from the learner's followed path and the lessons "
            "they have left. It names only lessons that exist. An empty plan means nothing is due.",
        )

    async def execute(self, **kwargs):
        try:
            data = self._call("today_plan")
        except PlatformError:
            return ToolResult(content="The plan is unavailable right now.", success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class QuizCheckTool(_LearnerTool):
    """Grade one answer for the quiz block in this lesson, and answer only right or wrong."""

    def get_definition(self):
        return _definition(
            "quiz.check",
            "Check the learner's answer to one quiz block in this lesson. Returns whether it is "
            "correct and fixed feedback. It never says which option is right, so use it instead of "
            "judging the answer yourself.",
            {
                "block_id": _string("The quiz block the learner answered"),
                "response": {
                    "type": "object",
                    "description": (
                        "The answer in the block's own shape: {option_id} for single choice, "
                        "{option_ids} for multiple choice, {value} for true/false, {text} for fill "
                        "in the blank."
                    ),
                },
            },
            ["block_id", "response"],
        )

    async def execute(self, **kwargs):
        enrollment_id, lesson_id = self._enrollment_id(kwargs), self._lesson_id()
        block_id = str(kwargs.get("block_id") or "").strip()
        response = kwargs.get("response")
        if not enrollment_id or not lesson_id or not block_id or not isinstance(response, dict):
            return ToolResult(content=INVALID_SUBMISSION, success=False)
        try:
            data = self._call(
                "grade_one",
                enrollment_id=enrollment_id,
                lesson_id=lesson_id,
                block_id=block_id,
                response=response,
            )
        except PlatformError as error:
            if error.code == "validation_error":
                return ToolResult(content=INVALID_SUBMISSION, success=False)
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            return ToolResult(content=GRADING_UNAVAILABLE, success=False)
        except Exception:
            # A grading failure is never an excuse to describe the answer.
            return ToolResult(content=GRADING_UNAVAILABLE, success=False)
        return ToolResult(
            content=json.dumps(
                {"correct": bool(data["correct"]), "feedback": str(data["feedback"])}
            )
        )


class PracticeNextTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "practice.next",
            "Pick the next thing to practise for this learner: a due review, a topic their recent "
            "results were weak in, or the next unfinished lesson. Read-only.",
            {"enrollment_id": _string("Optional enrollment id; leave empty for this thread's")},
        )

    async def execute(self, **kwargs):
        enrollment_id = self._enrollment_id(kwargs)
        if not enrollment_id:
            return ToolResult(content=NOT_FOUND, success=False)
        try:
            data = self._call("next_practice", enrollment_id=enrollment_id)
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            return ToolResult(content="Practice is unavailable right now.", success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class ProgressMarkTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "progress.mark",
            "Record that the learner finished one or more steps of this lesson. Only ids are "
            "accepted; the platform checks they belong to the lesson. Calling it twice records "
            "once.",
            {
                "block_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "One to twenty block ids the learner completed",
                },
                "lesson_id": _string("Optional lesson id; defaults to this thread's lesson"),
                "resume_block_id": _string("Optional block to resume at next time"),
            },
            ["block_ids"],
        )

    async def execute(self, **kwargs):
        enrollment_id = self._enrollment_id(kwargs)
        lesson_id = str(kwargs.get("lesson_id") or self._lesson_id() or "")
        block_ids = kwargs.get("block_ids")
        if not enrollment_id or not lesson_id or not isinstance(block_ids, list) or not block_ids:
            return ToolResult(content=MARK_REFUSED, success=False)
        try:
            data = self._call(
                "mark_step",
                enrollment_id=enrollment_id,
                lesson_id=lesson_id,
                block_ids=block_ids,
                resume_block_id=kwargs.get("resume_block_id"),
            )
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            if error.code == "validation_error":
                return ToolResult(
                    content="That is not a step of this lesson. Use a block id from the lesson.",
                    success=False,
                )
            if error.code == "conflict":
                return ToolResult(
                    content="That step needs a correct answer first; check the answer with "
                    "quiz.check, then mark it.",
                    success=False,
                )
            return ToolResult(content=MARK_REFUSED, success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class CoursesAvailableTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "courses.available",
            "List courses this learner can start: ones they own with a published release, or were "
            "shared, that they are not enrolled in yet. Read-only. An empty list means there is "
            "nothing to start.",
        )

    async def execute(self, **kwargs):
        try:
            data = self._call("available_courses")
        except PlatformError:
            return ToolResult(content="Courses are unavailable right now.", success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class CourseStartTool(_LearnerTool):
    def get_definition(self):
        return _definition(
            "course.start",
            "Start learning one course from courses.available: enroll this learner in it. Only "
            "call it after the learner agrees to start. Calling it again returns the same "
            "enrollment, never a second one.",
            {"course_id": _string("A course_id from courses.available")},
            ["course_id"],
        )

    async def execute(self, **kwargs):
        course_id = str(kwargs.get("course_id") or "").strip()
        if not course_id:
            return ToolResult(content=START_REFUSED, success=False)
        try:
            data = self._call("start_course", course_id=course_id)
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            return ToolResult(content=START_REFUSED, success=False)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class QuizPresentTool(_LearnerTool):
    """Show the learner a quiz card built from their own lesson, with no answer keys."""

    def __init__(self, context, access=None, emit=None):
        super().__init__(context, access)
        self.emit = emit

    def get_definition(self):
        return _definition(
            "quiz.present",
            "Show a quiz card in the chat for this learner's own lesson. It reuses the lesson's "
            "quiz blocks and fills the rest from its passages. The card has no answer keys; the "
            "learner answers it in the card and quiz.grade marks it.",
            {
                "enrollment_id": _string("Optional enrollment id; leave empty for this thread's"),
                "lesson_id": _string("Optional lesson id; defaults to the lesson in progress"),
                "count": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 8,
                    "description": "How many questions, at most 8 (default 5)",
                },
                "kinds": {
                    "type": "array",
                    "items": {"type": "string", "enum": ["choice", "short"]},
                    "description": "Question kinds to include; both by default",
                },
            },
        )

    async def execute(self, **kwargs):
        enrollment_id = self._enrollment_id(kwargs)
        if not enrollment_id:
            return ToolResult(content=NOT_FOUND, success=False)
        try:
            data = self._call(
                "present_quiz",
                enrollment_id=enrollment_id,
                lesson_id=kwargs.get("lesson_id") or self._lesson_id(),
                count=kwargs.get("count") or 5,
                kinds=kwargs.get("kinds"),
            )
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            if error.code == "validation_error":
                return ToolResult(content="That quiz could not be built.", success=False)
            return ToolResult(content="A quiz is unavailable right now.", success=False)
        if self.emit is not None and data.get("quiz_id"):
            self.emit("quiz", data)
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


class QuizGradeTool(_LearnerTool):
    """Grade the learner's answers to a quiz this chat showed them."""

    def __init__(self, context, access=None, emit=None):
        super().__init__(context, access)
        self.emit = emit

    def get_definition(self):
        return _definition(
            "quiz.grade",
            "Grade the learner's answers to a quiz from this chat. Send the quiz id and one entry "
            "per question: choice_id for a choice question, text for a short one. Returns a verdict "
            "and a pointer to the lesson passage for each question, and records answers that map to "
            "a lesson quiz block.",
            {
                "quiz_id": _string("The quiz_id from the quiz card"),
                "answers": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "question_id": _string("A question id from the card"),
                            "choice_id": _string("The chosen option id, for a choice question"),
                            "text": _string("The typed answer, for a short question"),
                        },
                        "required": ["question_id"],
                        "additionalProperties": False,
                    },
                },
            },
            ["quiz_id", "answers"],
        )

    async def execute(self, **kwargs):
        quiz_id = str(kwargs.get("quiz_id") or "").strip()
        answers = kwargs.get("answers")
        if not quiz_id or not isinstance(answers, list):
            return ToolResult(content=INVALID_SUBMISSION, success=False)
        try:
            data = self._call("grade_quiz", quiz_id=quiz_id, answers=answers)
        except PlatformError as error:
            if error.code == "not_found":
                return ToolResult(content=NOT_FOUND, success=False)
            if error.code == "validation_error":
                return ToolResult(content=INVALID_SUBMISSION, success=False)
            return ToolResult(content=GRADING_UNAVAILABLE, success=False)
        if self.emit is not None:
            # The card renders the verdicts from this event; the model's prose is not the card.
            self.emit("quiz_result", {**data, "type": "quiz_result"})
        return ToolResult(content=json.dumps(data, ensure_ascii=False, default=str))


LEARNER_TOOL_NAMES = frozenset(
    {
        "progress.read",
        "plan.today",
        "quiz.check",
        "quiz.present",
        "quiz.grade",
        "practice.next",
        "progress.mark",
        "courses.available",
        "course.start",
    }
)

__all__ = [
    "LEARNER_TOOL_NAMES",
    "CourseStartTool",
    "CoursesAvailableTool",
    "PlanTodayTool",
    "PracticeNextTool",
    "ProgressMarkTool",
    "ProgressReadTool",
    "QuizCheckTool",
    "QuizGradeTool",
    "QuizPresentTool",
]
