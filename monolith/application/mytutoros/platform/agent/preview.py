"""What a proposal card draws beside its summary: the outline, or what each change replaces.

The ops are the record. This is the display copy the ``proposal`` event carries and the chat
redraws after a reload, so the person can read the whole change before they accept it:

* a new course's outline is read from its staged content, so it needs no storage of its own;
* a learning path's before and after, and a course edit's fields, are stored on the proposal
  when it is staged, because the ops alone do not say what they replaced.
"""

from uuid import UUID

MAX_TEXT = 200
MAX_MODULES = 20
MAX_LESSONS = 20
MAX_PATH_ITEMS = 30
MAX_FIELDS = 20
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


def valid_preview(value) -> bool:
    """Shape check for a stored preview. ``None`` is valid: a proposal may have none."""
    if value is None:
        return True
    if not isinstance(value, dict):
        return False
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
