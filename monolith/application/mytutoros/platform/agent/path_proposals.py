"""Learning-path proposals: staged by the agent, applied only when the creator accepts.

A path proposal lives on the producing task's ``output["proposal"]`` (``kind: "path"``), like a
create-course proposal, because it has no course to hang a ``DraftProposal`` row on. It is either
a new path (``path_id`` null; the first op is ``create_path``) or edits to one of the person's own
paths (``path_id`` set, ``base_revision`` = the path revision when staged).

Who decides what:

* Tenant and owner always come from the actor built from the server task row. A path id the model
  names is only a target: it is looked up through :class:`PathAccess` (own paths in the actor's
  tenant, the service's own manage check), and the accept re-checks it with the locked row.
* Courses are named by ``release_id``. Staging checks each one is a readable release that is public
  or the author's own; the paths service checks again at accept.
* The ops are replayed on the path's *current* items at accept, so a path edited in between is
  never overwritten blindly: an op that no longer fits makes the proposal ``stale`` (409).
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from uuid import UUID, uuid4

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from .navigation import target_of
from .preview import path_preview, valid_preview

PATH = "path"
MAX_ITEMS = 30
LEVELS = ("beginner", "intermediate", "advanced")


class PathOpError(ValueError):
    """An op does not fit the items it is applied to."""


def _uuid(value, label):
    try:
        return str(UUID(str(value)))
    except (TypeError, ValueError):
        raise PathOpError(f"{label} must be an id from path.courses") from None


def apply_path_ops(items, ops):
    """Apply course ops to ``[{"release_id", "note"}]`` in order, on a copy. Raises PathOpError."""
    working = deepcopy(items)
    for op in ops:
        kind = op.get("op")
        if kind == "create_path":
            continue
        release_id = op.get("release_id")
        position = next(
            (i for i, item in enumerate(working) if item["release_id"] == release_id), None
        )
        if kind == "add_course":
            if position is not None:
                raise PathOpError("that course is already in the path")
            if len(working) >= MAX_ITEMS:
                raise PathOpError(f"a path holds at most {MAX_ITEMS} courses")
            index = op.get("index")
            index = len(working) if index is None else index
            if (
                isinstance(index, bool)
                or not isinstance(index, int)
                or not 0 <= index <= len(working)
            ):
                raise PathOpError("index is outside the path")
            working.insert(index, {"release_id": release_id, "note": op.get("note")})
        elif kind == "remove_course":
            if position is None:
                raise PathOpError("that course is not in the path")
            del working[position]
        elif kind == "move_course":
            if position is None:
                raise PathOpError("that course is not in the path")
            index = op.get("index")
            if (
                isinstance(index, bool)
                or not isinstance(index, int)
                or not 0 <= index < len(working)
            ):
                raise PathOpError("index is outside the path")
            working.insert(index, working.pop(position))
        else:
            raise PathOpError("unknown path operation")
    return working


class PathAccess:
    """Server-side reads and checks for path tools. Built from the task row, not from the model."""

    def __init__(self, session_factory, user_id, tenant_id):
        self._factory = session_factory
        self._user_id = user_id
        self._tenant_id = tenant_id

    def _actor(self, session):
        from .loop import task_actor

        return task_actor(session, {"user_id": self._user_id, "tenant_id": self._tenant_id})

    def releases(self, limit=50):
        """The person's own published course releases, newest first."""
        from mytutoros.platform.courses.models import CourseRelease

        with self._factory() as session:
            actor = self._actor(session)
            rows = session.scalars(
                select(CourseRelease)
                .where(
                    CourseRelease.tenant_id == actor.tenant_id,
                    CourseRelease.owner_id == actor.user_id,
                )
                .order_by(CourseRelease.published_at.desc())
                .limit(limit)
            ).all()
            return [
                {
                    "release_id": str(row.id),
                    "course_id": str(row.course_id),
                    "release_number": row.release_number,
                    "title": (row.snapshot or {}).get("title", ""),
                }
                for row in rows
            ]

    def check_release(self, release_id):
        """The release title, or a ``PlatformError`` when it cannot go in this person's path."""
        from mytutoros.platform.paths.service import _validated_item

        with self._factory() as session:
            release = _validated_item(session, self._actor(session), UUID(release_id))
            return (release.snapshot or {}).get("title", "")

    def paths(self, limit=25):
        from mytutoros.platform.paths import service

        with self._factory() as session:
            actor = self._actor(session)
            page = service.list_paths(session, actor, limit)
            return [self._summary(session, actor, item) for item in page["items"]]

    def load(self, path_id):
        """``(revision, items)`` of one of the person's own paths. Anything else is ``not_found``.

        Each item carries its course title, so a staged edit can show what it replaces.
        """
        from mytutoros.platform.paths import service

        with self._factory() as session:
            actor = self._actor(session)
            path = service._load_path(session, UUID(path_id))
            if not service._can_manage(session, actor, path):
                raise PlatformError("not_found")
            items = [
                {
                    "release_id": str(item.release_id),
                    "note": item.note,
                    "title": self._release_title(session, item.release_id),
                }
                for item in service._items(session, path.id)
            ]
            return path.revision, items

    def _release_title(self, session, release_id):
        from mytutoros.platform.courses.models import CourseRelease

        release = session.get(CourseRelease, release_id)
        return str((release.snapshot or {}).get("title", "")) if release is not None else ""

    def _summary(self, session, actor, summary):
        from mytutoros.platform.paths import service

        path = service._load_path(session, UUID(summary["id"]))
        return {
            "path_id": summary["id"],
            "title": summary["title"],
            "revision": summary["revision"],
            "items": [
                {"release_id": str(item.release_id)} for item in service._items(session, path.id)
            ],
        }


@dataclass
class PathRecorder:
    """Stage one path proposal for one task. Never writes product data."""

    access: object
    slot: object = None
    path_id: str | None = None
    base_revision: int = 0
    meta: dict | None = None
    ops: list = field(default_factory=list)
    _base_items: list = field(default_factory=list, repr=False)
    _items: list = field(default_factory=list, repr=False)
    #: Course title by release id, for what the card shows before and after.
    _titles: dict = field(default_factory=dict, repr=False)
    _created_at: str = field(default="", repr=False)

    def _claim(self):
        if self.slot is not None and not self.slot.claim(PATH):
            raise ValueError(
                "Another proposal is already open in this turn. Wait for the person to accept it."
            )

    def create(self, meta, release_ids):
        if self.path_id or self.meta is not None:
            raise ValueError("This turn already proposes a path.")
        self._claim()
        self.meta = meta
        self._base_items, self._items = [], []
        self._created_at = utcnow().isoformat()
        self.ops.append({"op": "create_path", "path": meta})
        try:
            for release_id in release_ids:
                self.add(None, release_id, None, None)
        except ValueError:
            # All or nothing: a bad course leaves no half-built path behind.
            self.meta, self._items, self.ops = None, [], []
            self._release_if_empty()
            raise

    def _target(self, path_id):
        if self.meta is not None:
            if path_id:
                raise ValueError("This turn creates a new path; leave path_id out.")
            return
        if self.path_id is None:
            path_id = _uuid(path_id, "path_id")
            try:
                revision, items = self.access.load(path_id)
            except PlatformError:
                raise ValueError("Path not found among your paths.") from None
            self._claim()
            self.path_id, self.base_revision = path_id, revision
            self._base_items, self._items = deepcopy(items), deepcopy(items)
            self._titles.update({item["release_id"]: item.get("title", "") for item in items})
            self._created_at = utcnow().isoformat()
        elif path_id is not None and _uuid(path_id, "path_id") != self.path_id:
            raise ValueError("This turn edits one path only.")

    def _release_if_empty(self):
        """Nothing was staged: give the turn's proposal slot back so another kind may use it."""
        if not self.ops:
            self.path_id, self.base_revision = None, 0
            if self.slot is not None and self.slot.kind == PATH:
                self.slot.kind = None

    def _stage(self, op):
        try:
            self._items = apply_path_ops(self._items, [op])
        except ValueError:
            self._release_if_empty()
            raise
        self.ops.append(op)
        return len(self.ops) - 1

    def add(self, path_id, release_id, index, note):
        self._target(path_id)
        release_id = _uuid(release_id, "release_id")
        try:
            title = self.access.check_release(release_id)
        except PlatformError:
            self._release_if_empty()
            raise ValueError(
                "That course cannot go in a path: use a release from path.courses."
            ) from None
        self._titles[release_id] = str(title or "")
        note = " ".join(str(note).split())[:500] if note else None
        return self._stage(
            {"op": "add_course", "release_id": release_id, "index": index, "note": note}
        )

    def remove(self, path_id, release_id):
        self._target(path_id)
        return self._stage({"op": "remove_course", "release_id": _uuid(release_id, "release_id")})

    def move(self, path_id, release_id, index):
        self._target(path_id)
        return self._stage(
            {"op": "move_course", "release_id": _uuid(release_id, "release_id"), "index": index}
        )

    def summary(self):
        if not self.ops:
            return ""
        if self.meta is not None:
            return f"Create path {self.meta['title']} ({len(self._items)} courses)"[:2000]
        return f"Change path: {len(self.ops)} edit(s), {len(self._items)} courses after"[:2000]

    def preview(self):
        """Course titles before the change and after it, for the card."""
        before = [item.get("title", "") for item in self._base_items]
        after = [self._titles.get(item["release_id"], "") for item in self._items]
        return path_preview(before, after)

    def snapshot(self, status="pending", proposal_id=None):
        if not self.ops:
            return None
        return {
            "id": str(proposal_id) if proposal_id is not None else str(uuid4()),
            "kind": PATH,
            "course_id": None,
            "path_id": self.path_id,
            "base_revision": int(self.base_revision),
            "ops": list(self.ops),
            "path": deepcopy(self.meta) if self.meta is not None else None,
            "summary": self.summary(),
            "preview": self.preview(),
            "status": status,
            "created_at": self._created_at or utcnow().isoformat(),
        }


def valid_path_proposal(proposal) -> bool:
    try:
        if proposal.get("path_id") is not None:
            UUID(str(proposal["path_id"]))
        if proposal.get("created_path_id") is not None:
            UUID(str(proposal["created_path_id"]))
        ops = proposal["ops"]
    except Exception:
        return False
    creating = proposal.get("path_id") is None
    meta = proposal.get("path")
    return (
        proposal.get("course_id") is None
        and isinstance(ops, list)
        and 1 <= len(ops) <= 200
        and all(isinstance(op, dict) and op.get("op") in _OPS for op in ops)
        and (
            isinstance(meta, dict) and isinstance(meta.get("title"), str)
            if creating
            else meta is None
        )
        and (ops[0].get("op") == "create_path") == creating
        and isinstance(proposal.get("base_revision"), int)
        and valid_preview(proposal.get("preview"))
    )


_OPS = {"create_path", "add_course", "remove_course", "move_course"}


def accept_path(session, actor, task, proposal, sync_output):
    """Create or update the path, once, as the accepting person. ``task`` is already locked."""
    from mytutoros.platform.paths import service
    from mytutoros.platform.paths.schemas import PathItemInput, PathUpdate

    status = proposal.get("status")
    if status == "accepted":
        target = UUID(str(proposal.get("created_path_id") or proposal["path_id"]))
        return _result(proposal, service.get_path(session, actor, target))
    if status != "pending":
        raise PlatformError(
            "conflict", "This proposal is no longer pending", details={"status": status}
        )
    ops = list(proposal["ops"])
    if proposal.get("path_id") is None:
        meta = proposal["path"]
        items = apply_path_ops([], ops)
        detail = service.create_path(
            session,
            actor,
            meta["title"],
            meta.get("description", ""),
            None,
            meta.get("topic", ""),
            meta.get("level", "beginner"),
            "private",
            [{"release_id": UUID(item["release_id"]), "note": item["note"]} for item in items],
        )
        updated = sync_output(
            {
                "status": "accepted",
                "created_path_id": detail["id"],
                "target": target_of("path", detail["id"], detail["title"], "created"),
            }
        )
        return _result({**proposal, **updated}, detail)
    path_id = UUID(str(proposal["path_id"]))
    path = service._load_path(session, path_id, lock=True)
    if not service._can_manage(session, actor, path):
        # Another tenant, another owner, or a withdrawn role: indistinguishable from missing.
        raise PlatformError("not_found")
    current = [
        {"release_id": str(item.release_id), "note": item.note}
        for item in service._items(session, path.id)
    ]
    reason = None
    items = []
    if path.revision != proposal["base_revision"]:
        reason = "path_changed"
    else:
        try:
            items = apply_path_ops(current, ops)
        except PathOpError as error:
            reason = str(error)
    if reason is not None:
        updated = sync_output({"status": "stale"})
        return {
            "stale": True,
            "code": "proposal_stale",
            "message": "This proposal is out of date",
            "details": {"reason": reason},
            "proposal": {**proposal, **updated, "task_id": str(task.id)},
            "revision": path.revision,
        }
    detail = service.update_path(
        session,
        actor,
        path_id,
        path.revision,
        PathUpdate(
            items=[
                PathItemInput(release_id=UUID(item["release_id"]), note=item["note"])
                for item in items
            ]
        ),
    )
    updated = sync_output(
        {
            "status": "accepted",
            "target": target_of("path", path_id, detail["title"], "updated"),
        }
    )
    return _result({**proposal, **updated}, detail)


def _result(proposal, detail):
    action = "updated" if proposal.get("path_id") else "created"
    return {
        "proposal": {**proposal, "task_id": proposal.get("id")},
        "path": {
            "id": detail["id"],
            "title": detail["title"],
            "revision": detail["revision"],
            "item_count": detail["item_count"],
        },
        "target": target_of("path", detail["id"], detail["title"], action),
    }
