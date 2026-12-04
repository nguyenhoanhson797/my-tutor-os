"""What a proposal card draws beside its summary: the outline, or what each change replaces.

The ops are the record. This is the display copy the ``proposal`` event carries and the chat
redraws after a reload, so the person can read the whole change before they accept it:

* a new course's outline is read from its staged content, so it needs no storage of its own;
* a learning path's before and after, and a course edit's fields, are stored on the proposal
  when it is staged, because the ops alone do not say what they replaced;
* a block-level change (the AI Assist quiz draft) is summarised as a short list of the blocks
  added, updated and removed. The summary names what changed and in what order; the block
  itself stays in the op, and the studio renders it from there through the learner block
  renderer. Never the full block here: an event payload is not the place for one.
"""

from uuid import UUID

MAX_TEXT = 200
MAX_MODULES = 20
MAX_LESSONS = 20
MAX_PATH_ITEMS = 30
MAX_FIELDS = 20
MAX_BLOCKS = 50
FIELD_SCOPES = ("course", "module", "lesson")


def _text(value, limit=MAX_TEXT):
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        value = ", ".join(str(item) for item in value if item is not None)
    elif isinstance(value, dict):
        return ""
    return " ".join(str(value).split())[:limit]


def outline_of(course) -> dict:
    """The modules of a staged course, each with its lesson titles, in order."""
    modules = []
    for module in course.get("modules") or []:
        modules.append(
            {
                "title": _text(module.get("title")),
                "lessons": [_text(lesson.get("title")) for lesson in module.get("lessons") or []],
            }
        )
    return {"outline": modules}


def path_preview(before, after) -> dict:
    """Course titles of a path as it is, and as the proposal would leave it."""
    return {
        "before": [_text(title) for title in before][:MAX_PATH_ITEMS],
        "after": [_text(title) for title in after][:MAX_PATH_ITEMS],
    }


def fields_preview(rows) -> dict:
    """Each changed field of a course, module or lesson, with the value it replaces."""
    return {
        "fields": [
            {
                "scope": row["scope"],
                "field": _text(row["field"], 40),
                "before": _text(row["before"]),
                "after": _text(row["after"]),
            }
            for row in rows[:MAX_FIELDS]
        ]
    }


#: The one-line title a block gets in the summary: the field that says what the block is about.
_TITLE_FIELDS = {
    "heading": "text",
    "rich_text": "markdown",
    "callout": "title",
    "quote": "markdown",
    "image": "alt",
    "file_embed": "title",
    "video": "title",
    "code": "caption",
    "diagram": "alt",
    "quiz.single_choice": "prompt",
    "quiz.multiple_choice": "prompt",
    "quiz.true_false": "prompt",
    "quiz.fill_blank": "prompt",
    "flashcards": "cards",
    "reflection": "prompt",
}


def _title(block) -> str:
    """A short title for a block: its question, heading or label, never the whole block."""
    data = block.get("data") if isinstance(block, dict) else None
    if not isinstance(data, dict):
        return ""
    field = _TITLE_FIELDS.get(str(block.get("type") or ""))
    if field is None:
        return ""
    value = data.get(field)
    if field == "cards" and isinstance(value, list):
        # A flashcard deck is titled by its first card's front.
        first = value[0] if value else None
        value = first.get("front") if isinstance(first, dict) else None
    return _text(value)


def _block_summary(block) -> dict:
    """A block as the change list names it: its type and a short title, never its content."""
    if not isinstance(block, dict):
        return {"type": "", "title": ""}
    return {"type": _text(block.get("type"), 40), "title": _title(block)}


def _lesson_of_block(content, block_id) -> str:
    """The lesson a block id lives in, from a course's content; "" when it is not there."""
    wanted = str(block_id or "")
    if not wanted or not isinstance(content, dict):
        return ""
    for module in content.get("modules") or []:
        for lesson in (module or {}).get("lessons") or []:
            for block in (lesson or {}).get("blocks") or []:
                if str((block or {}).get("id")) == wanted:
                    return str((lesson or {}).get("id") or "")
    return ""


def blocks_preview(ops, content=None) -> dict | None:
    """The block-level change a proposal stages, in op order; ``None`` when it stages none.

    ``added`` follows the ops so the card can show the drafted blocks in the order they will
    land. ``updated`` carries the block the op replaces and the short text it replaces it with,
    because an update op has no before value of its own and a full block is too large for an
    event. ``removed`` names the block the op takes away. The content itself is never copied
    here: the caller renders an added block from the op, not from this summary.

    ``content`` is the draft the ops were validated against; it resolves the lesson of an update
    or remove op, which names only a block id. Without it those entries still appear, and
    ``lesson_id`` stays "" when no add op names one.
    """
    added, updated, removed = [], [], []
    lesson_id = ""
    for index, op in enumerate(ops if isinstance(ops, list) else []):
        if not isinstance(op, dict):
            continue
        kind = op.get("op")
        if kind == "add_block":
            if len(added) < MAX_BLOCKS:
                added.append({**_block_summary(op.get("block")), "index": index})
                if not lesson_id:
                    lesson_id = str(op.get("lesson_id") or "")
        elif kind == "update_block":
            if len(updated) < MAX_BLOCKS:
                updated.append(
                    {
                        "block_id": str(op.get("id") or ""),
                        "type": _text(
                            (op.get("block") or {}).get("type")
                            if isinstance(op.get("block"), dict)
                            else "",
                            40,
                        ),
                        "before": "",
                        "after": _title(op.get("block")),
                    }
                )
                if not lesson_id:
                    lesson_id = _lesson_of_block(content, op.get("id"))
        elif kind == "remove_block":
            if len(removed) < MAX_BLOCKS:
                removed.append({"block_id": str(op.get("id") or ""), "type": ""})
                if not lesson_id:
                    lesson_id = _lesson_of_block(content, op.get("id"))
    if not (added or updated or removed) or not is_uuid(lesson_id):
        return None
    return {
        "blocks": {
            "lesson_id": lesson_id,
            "added": added,
            "updated": updated,
            "removed": removed,
        }
    }


def for_proposal(proposal) -> dict | None:
    """The preview a proposal's card draws, or ``None`` when there is nothing to show."""
    stored = proposal.get("preview")
    if isinstance(stored, dict) and stored:
        return stored
    course = proposal.get("course")
    if proposal.get("kind") == "create_course" and isinstance(course, dict):
        return outline_of(course)
    return None


def _strings(value, limit):
    return (
        isinstance(value, list) and len(value) <= limit and all(isinstance(x, str) for x in value)
    )


def _valid_blocks(value) -> bool:
    """Exactly the shape ``blocks_preview`` produces: three capped lists of short entries."""
    if not isinstance(value, dict) or set(value) != {
        "lesson_id",
        "added",
        "updated",
        "removed",
    }:
        return False
    lesson_id = value["lesson_id"]
    if not isinstance(lesson_id, str) or not lesson_id or not is_uuid(lesson_id):
        return False
    added, updated, removed = value["added"], value["updated"], value["removed"]
    if not all(
        isinstance(items, list) and len(items) <= MAX_BLOCKS for items in (added, updated, removed)
    ):
        return False
    if not (added or updated or removed):
        return False
    if not all(
        isinstance(row, dict)
        and set(row) == {"type", "title", "index"}
        and isinstance(row["type"], str)
        and isinstance(row["title"], str)
        and len(row["title"]) <= MAX_TEXT
        and isinstance(row["index"], int)
        and not isinstance(row["index"], bool)
        and 0 <= row["index"] <= 200
        for row in added
    ):
        return False
    if not all(
        isinstance(row, dict)
        and set(row) == {"block_id", "type", "before", "after"}
        and all(isinstance(row[key], str) for key in ("block_id", "type", "before", "after"))
        and is_uuid(row["block_id"])
        and len(row["before"]) <= MAX_TEXT
        and len(row["after"]) <= MAX_TEXT
        for row in updated
    ):
        return False
    return all(
        isinstance(row, dict)
        and set(row) == {"block_id", "type"}
        and isinstance(row["type"], str)
        and is_uuid(row["block_id"])
        for row in removed
    )


def valid_preview(value) -> bool:
    """Shape check for a stored preview. ``None`` is valid: a proposal may have none."""
    if value is None:
        return True
    if not isinstance(value, dict):
        return False
    if set(value) == {"blocks"}:
        return _valid_blocks(value["blocks"])
    if set(value) == {"before", "after"}:
        return _strings(value["before"], MAX_PATH_ITEMS) and _strings(
            value["after"], MAX_PATH_ITEMS
        )
    if set(value) == {"fields"}:
        rows = value["fields"]
        return (
            isinstance(rows, list)
            and len(rows) <= MAX_FIELDS
            and all(
                isinstance(row, dict)
                and set(row) == {"scope", "field", "before", "after"}
                and row["scope"] in FIELD_SCOPES
                and all(isinstance(row[key], str) for key in ("field", "before", "after"))
                for row in rows
            )
        )
    return False


def is_uuid(value) -> bool:
    try:
        UUID(str(value))
    except (TypeError, ValueError):
        return False
    return True
