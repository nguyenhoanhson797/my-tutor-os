"""The three agent modes: what each one may do, and what it can teach itself.

A mode is the smallest honest description of "what is this turn for":

- ``chat`` - talk about the course the person can read.
- ``build`` - change the course, always by staging a proposal.
- ``teach`` - tutor one learner inside one lesson.

Three things vary by mode, and only these: the **tool allowlist**, a **guideline block** appended to
the system prompt, and a **skill index**. The index is one line per card; the body is fetched with
``skill.read`` only when the model decides it needs it, so the prompt stays small and a mode can
carry more guidance than would fit inline.

A run starts in the mode its task type implies and may switch once or more for the rest of that
run (``mode.switch``). Nothing is persisted: a new run starts where its task type says, which is
the contract's rule and removes any need for a migration.
"""

from dataclasses import dataclass

CHAT = "chat"
BUILD = "build"
TEACH = "teach"
MODES = (CHAT, BUILD, TEACH)
DEFAULT_MODE = CHAT

#: A task type that changes the course starts in build; a lesson chat starts in teach.
MODE_BY_TASK_TYPE = {
    "home_chat": CHAT,
    "recommend": CHAT,
    "builder_chat": BUILD,
    "assist_block": BUILD,
    "assist_quiz": BUILD,
    "assist_explain": BUILD,
    "learner_chat": TEACH,
}

#: Tools that only exist because modes exist. They are allowed in every mode.
MODE_TOOL_NAMES = frozenset({"skill.read", "mode.switch"})

#: Opens a course or path the person owns, behind a button. Offered in chat and in build.
NAVIGATION_TOOL_NAMES = frozenset({"app.open"})

#: Learning-path tools: reads and staged edits. They need no course, so build mode offers them
#: with or without one.
PATH_TOOL_NAMES = frozenset(
    {
        "path.courses",
        "path.list",
        "propose.create_path",
        "propose.path_add_course",
        "propose.path_remove_course",
        "propose.path_reorder",
    }
)

#: Build tools that need no course: they start one. Offered only while the run has no course.
CREATE_TOOL_NAMES = frozenset({"propose.create_course"})

#: Build tools that edit the course the run is bound to. Offered only once it has one.
COURSE_BOUND_TOOL_NAMES = frozenset(
    {
        "propose.update_course",
        "propose.update_module",
        "propose.update_lesson",
        "propose.add_module",
        "propose.add_lesson",
        "propose.add_block",
        "propose.update_block",
        "propose.move",
        "propose.remove",
        "quiz.generate",
    }
)


def tool_fits_course(tool_name: str, has_course: bool) -> bool:
    """A create tool needs no course yet; a course-bound tool needs one. Others do not care."""
    if tool_name in CREATE_TOOL_NAMES:
        return not has_course
    if tool_name in COURSE_BOUND_TOOL_NAMES:
        return has_course
    return True


#: The prompt budget for the mode block. A test pins it; growing the index is the easy way to
#: blow up every turn's context, so the ceiling is explicit rather than discovered.
MODE_PROMPT_LIMIT_CHARS = 1400
#: The extra budget the workspace's own skills may add to that block. The service caps how many
#: a workspace may store and how long each line is (``workspace_skills``), so this is a pinned
#: worst case, not a runtime clamp.
WORKSPACE_SKILL_INDEX_BUDGET_CHARS = 1100


@dataclass(frozen=True)
class SkillCard:
    name: str
    summary: str
    body: str


@dataclass(frozen=True)
class AgentMode:
    name: str
    guideline: str
    tools: frozenset[str]
    skills: tuple[SkillCard, ...]
    switch_targets: frozenset[str]


_CHAT = AgentMode(
    name=CHAT,
    guideline=(
        "Answer what was asked, from the course the person can read. Keep the reply short and "
        "concrete, and end with one next step they can take. Read their progress and today's plan "
        "before you advise: report only what the record holds, and if it holds nothing, say so. "
        "You cannot change the course in this mode: if the request is to create or change a "
        "course, call mode.switch to build instead of refusing or describing the change as done. "
        "Read the learner profile before you advise what to learn: if it names a related "
        "background, say so and offer the path framed from it. If there is none, invent none; ask "
        "at most one short question. When they state a fact about themselves, call memory.remember. "
        "With no enrollment, when they ask what to learn, or name a course they published, call "
        "courses.available and propose the best match, then offer to start it; call course.start "
        "only after they agree, and give them the returned route to open it."
    ),
    tools=frozenset(
        {
            "outline.read",
            "lesson.read",
            "memory.remember",
            "progress.read",
            "plan.today",
            "courses.available",
            "course.start",
            # The same quiz card the teach mode shows: a learner asks in the home chat too,
            # and the home_chat allowlist already carries both tools.
            "quiz.present",
            "quiz.grade",
        }
    )
    | MODE_TOOL_NAMES
    | NAVIGATION_TOOL_NAMES,
    skills=(
        SkillCard(
            name="grounded-answer",
            summary="answer only from the supplied course data",
            body=(
                "Use the outline and lesson you were given. If the answer is not in them, say so "
                "and name what would be needed. Never fill a gap with general knowledge about the "
                "subject and never state a quiz answer."
            ),
        ),
        SkillCard(
            name="study-plan",
            summary="turn a goal into a short ordered plan",
            body=(
                "Pick at most three lessons that already exist. Order them by dependency, not by "
                "number. For each, one line: what it covers and why it comes at that point. Do not "
                "invent lessons that are not in the outline."
            ),
        ),
        SkillCard(
            name="progress-honest",
            summary="report the record, never an estimate",
            body=(
                "progress.read returns completions, the current lesson and stored scores. State "
                "only those. No percentage, streak or score that is not in the result, no guessed "
                "reason a lesson was missed. When two enrollments disagree, name the course."
            ),
        ),
        SkillCard(
            name="today-plan",
            summary="one short ordered plan from what is actually due",
            body=(
                "Call plan.today, then give at most three steps in its order. Each step names one "
                "lesson title from the result and one sentence on why now. An empty plan means say "
                "plainly that nothing is due, and offer one lesson the learner already has."
            ),
        ),
    ),
    switch_targets=frozenset({BUILD, TEACH}),
)

_BUILD = AgentMode(
    name=BUILD,
    guideline=(
        "Stage every change as a proposal: the person accepts it, not you. Never claim a change "
        "was made. Read before you write, keep the edit inside the course you were given, and if "
        "you need a decision only the person can make, ask one question. With no course yet, "
        "start one with propose.create_course; it exists once they accept it. Before you propose "
        "a course or path, read the learner profile: if it names a related background, frame it "
        "from there (Python for TypeScript developers: map types, async, packaging, tooling to "
        "what they know) and say so in the summary and audience. With no profile, invent none: ask "
        "at most one short question and offer memory.remember for the answer."
    ),
    tools=frozenset(
        {
            "outline.read",
            "lesson.read",
            "propose.create_course",
            "propose.update_course",
            "propose.update_module",
            "propose.update_lesson",
            "propose.add_module",
            "propose.add_lesson",
            "propose.add_block",
            "propose.update_block",
            "propose.move",
            "propose.remove",
            "quiz.generate",
            "ask_user",
            # A chat that switched to build keeps its one memory tool; builder tasks never list it.
            "memory.remember",
        }
    )
    | PATH_TOOL_NAMES
    | MODE_TOOL_NAMES
    | NAVIGATION_TOOL_NAMES,
    skills=(
        SkillCard(
            name="lesson-shape",
            summary="order the blocks of one lesson",
            body=(
                "Open with one short block that states the goal, then explain, then show one "
                "worked example, then ask the learner to do something with it. Keep a lesson under "
                "eight blocks; if it needs more, propose two lessons."
            ),
        ),
        SkillCard(
            name="quiz-quality",
            summary="write questions that test the lesson, not memory of wording",
            body=(
                "One idea per question, four plausible options, one unambiguously correct. The "
                "distractors should be mistakes a learner actually makes. Never write a question "
                "whose answer is stated word for word in the lesson."
            ),
        ),
        SkillCard(
            name="lesson-budget",
            summary="size a lesson so one sitting finishes it",
            body=(
                "Aim at ten to twenty minutes: one goal, at most one worked example, one practice "
                "step. Cut narration before you cut practice. If the material needs more, propose "
                "two lessons that each stand alone."
            ),
        ),
        SkillCard(
            name="proposal-honest",
            summary="stage, never claim a change",
            body=(
                "Every change is one propose.* call against the revision you read. After staging, "
                "say what the proposal would change and that the person still has to accept it. "
                "Never say a lesson was added, moved or removed."
            ),
        ),
    ),
    switch_targets=frozenset({CHAT, TEACH}),
)

_TEACH = AgentMode(
    name=TEACH,
    guideline=(
        "Tutor one learner inside one lesson. Keep replies short and plain, and end with one "
        "small next step. You are never given quiz answers or explanations, so do not state or "
        "guess them: check a submitted answer with quiz.check, then give a hint or a different way "
        "to see it and invite another try. Record a finished step with progress.mark, once. "
        "Remember only what the learner says about themselves, in their own words. When they ask "
        "what the lesson covers, call lesson.read and answer from the whole lesson. When they ask "
        "about one passage or want a citation, call lesson.search, then cite the block you found "
        "by its id or label instead of guessing at a long lesson. When they ask for practice, "
        "call practice.next for the next step instead of writing your own question. Explain new "
        "ideas by analogy to the stack in the learner profile; with no profile, assume none."
    ),
    tools=frozenset(
        {
            "outline.read",
            "lesson.read",
            "lesson.search",
            "memory.remember",
            "quiz.check",
            # The quiz card in the chat and the answers it sends back: a learner who asks
            # for a quiz is in this mode, so presenting and grading must be reachable here,
            # inside the learner_chat allowlist that already carries both.
            "quiz.present",
            "quiz.grade",
            "practice.next",
            "progress.mark",
        }
    )
    | MODE_TOOL_NAMES,
    skills=(
        SkillCard(
            name="hint-ladder",
            summary="escalate hints instead of giving the answer",
            body=(
                "First hint: point at the part of the lesson that applies. Second: name the step "
                "they are missing. Third: work one similar example, not their example. Stop there "
                "and ask them to try again."
            ),
        ),
        SkillCard(
            name="explain-plainly",
            summary="explain one idea without new jargon",
            body=(
                "Use the words the lesson already uses. One idea per paragraph, two sentences "
                "each. If a term is unavoidable, define it in the same sentence, then use it once "
                "more so the learner sees it in context."
            ),
        ),
        SkillCard(
            name="grade-without-key",
            summary="check an answer without ever naming the key",
            body=(
                "Pass the learner's answer to quiz.check and repeat only its correct flag and "
                "feedback. Do not read the options back, rank them, or say which was close. On "
                "false, ask what they tried and offer the first hint of the ladder."
            ),
        ),
        SkillCard(
            name="mark-the-step",
            summary="record a step once, when it is finished",
            body=(
                "Call progress.mark with the block ids the learner actually finished, and only "
                "after they confirm. Never mark a step to be encouraging, never invent a block id, "
                "and never repeat the call: the same ids record once."
            ),
        ),
    ),
    switch_targets=frozenset({CHAT, BUILD}),
)

MODE_SPECS = {mode.name: mode for mode in (_CHAT, _BUILD, _TEACH)}


def mode_for_task_type(task_type: str) -> str:
    return MODE_BY_TASK_TYPE.get(task_type, DEFAULT_MODE)


def start_mode_for(task_type: str) -> str:
    """The mode a run of this task type starts in, for stored provenance (item 79).

    ``course_build`` has no conversational mode switch and is build work by construction,
    so its provenance mode is build rather than the chat default ``mode_for_task_type``
    would give a type outside the map.
    """
    if task_type == "course_build":
        return BUILD
    return mode_for_task_type(task_type)


def spec(mode: str) -> AgentMode:
    return MODE_SPECS.get(mode, MODE_SPECS[DEFAULT_MODE])


def tools_for_mode(mode: str) -> frozenset[str]:
    return spec(mode).tools


def switch_targets(mode: str) -> frozenset[str]:
    return spec(mode).switch_targets


def can_switch(current: str, target: str) -> bool:
    return target in spec(current).switch_targets


def skill_cards(mode: str, extra: tuple[SkillCard, ...] = ()) -> tuple[SkillCard, ...]:
    """The mode's own cards, then the workspace's, in that order.

    ``extra`` carries the workspace's enabled skills (``workspace_skills.enabled_cards``). A
    name collision cannot happen: the service refuses a workspace skill named like a built-in.
    """
    return spec(mode).skills + tuple(extra)


def read_skill(mode: str, name: str, extra: tuple[SkillCard, ...] = ()) -> str | None:
    """The card body, or None when this run does not carry that skill.

    None is the authorization answer: a skill outside the mode's index is not readable, whatever
    the model asks for. Workspace cards in ``extra`` are readable in every mode; a disabled or
    unadded workspace skill is absent here, which is the whole enforcement of the switch.
    """
    for card in spec(mode).skills:
        if card.name == name:
            return card.body
    for card in extra:
        if card.name == name:
            return card.body
    return None


def skill_index(mode: str, extra: tuple[SkillCard, ...] = ()) -> str:
    return "\n".join(f"- {card.name}: {card.summary}" for card in spec(mode).skills + tuple(extra))


def prompt_for(mode: str, base_prompt: str, extra: tuple[SkillCard, ...] = ()) -> str:
    """The system prompt for this run: the base rules, the mode guideline, and a small index."""
    chosen = spec(mode)
    index = skill_index(mode, extra)
    block = (
        f" You are in {chosen.name} mode. {chosen.guideline} "
        "Skills you can load on demand with skill.read (name: what it covers):\n"
        f"{index}\n"
        "Call mode.switch to change mode for the rest of this turn; the tool tells you which "
        "modes you may move to."
    )
    return base_prompt + block
