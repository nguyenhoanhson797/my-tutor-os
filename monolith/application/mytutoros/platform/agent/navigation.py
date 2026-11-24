"""Where the agent can send a person: a course they edit, or a learning path they own.

The model names a kind and an id, and nothing it names is trusted. The id must be one the person
can manage right now, checked on the database, and the title the chat shows is read here, not
taken from the model. A refusal is the same plain answer whether the id is missing, belongs to
someone else, or is not a course or path at all, so the tool never says which.
"""

from uuid import UUID

from mytutoros.platform.errors import PlatformError

from .preview import is_uuid

COURSE = "course"
PATH = "path"
TARGET_KINDS = (COURSE, PATH)
MAX_NAVIGATIONS = 5
MAX_TITLE = 200


def target_of(kind, target_id, title, action=None) -> dict:
    """The shape every target carries: the chat's button, the accept result and the stored turn."""
    value = {
        "kind": kind,
        "id": str(target_id),
        "title": " ".join(str(title or "").split())[:MAX_TITLE],
    }
    if action is not None:
        value["action"] = action
    return value


def resolve_target(session, actor, kind, target_id) -> dict:
    """``{kind, id, title}`` for a course or path this actor can manage. Raises ``PlatformError``.

    Courses need ``course.edit`` (the builder is for editors); paths need the path's own manage
    check, which covers the owner and an organization admin, and is ``not_found`` otherwise.
    """
    if kind not in TARGET_KINDS:
        raise PlatformError("validation_error", "Unknown target kind")
    try:
        uid = UUID(str(target_id))
    except (TypeError, ValueError):
        raise PlatformError("validation_error", "Invalid id") from None
    if kind == COURSE:
        from mytutoros.platform.courses.service import authorize_course_action

        record = authorize_course_action(session, actor, uid, "course.edit")
        title = (record.content or {}).get("title") or ""
    else:
        from mytutoros.platform.paths import service

        path = service._load_path(session, uid)
        if not service._can_manage(session, actor, path):
            raise PlatformError("not_found")
        title = path.title
    return target_of(kind, uid, title)


def valid_navigations(items) -> bool:
    """Shape check for the navigations a turn stored: a few targets, each with a kind and an id."""
    return (
        isinstance(items, list)
        and len(items) <= MAX_NAVIGATIONS
        and all(
            isinstance(item, dict)
            and set(item) == {"kind", "id", "title"}
            and item["kind"] in TARGET_KINDS
            and is_uuid(item["id"])
            and isinstance(item["title"], str)
            and len(item["title"]) <= MAX_TITLE
            for item in items
        )
    )


class NavigationRecorder:
    """The targets one turn opened, in order. Nothing is written: the output keeps the list."""

    def __init__(self):
        self.items: list[dict] = []

    def add(self, target: dict) -> None:
        key = (target["kind"], target["id"])
        if any((item["kind"], item["id"]) == key for item in self.items):
            return
        if len(self.items) >= MAX_NAVIGATIONS:
            return
        self.items.append({"kind": target["kind"], "id": target["id"], "title": target["title"]})

    def staged(self) -> list[dict]:
        return list(self.items)
