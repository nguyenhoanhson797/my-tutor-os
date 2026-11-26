"""Draft operations: typed structural edits applied in order to a copy, all or nothing."""

from copy import deepcopy

from pydantic import TypeAdapter, ValidationError

from mytutoros.platform.courses.schemas import (
    AddBlockOp,
    AddLessonOp,
    AddModuleOp,
    CourseInput,
    DraftOp,
    MoveBlockOp,
    MoveLessonOp,
    MoveModuleOp,
    RemoveBlockOp,
    RemoveLessonOp,
    RemoveModuleOp,
    UpdateBlockOp,
    UpdateCourseOp,
    UpdateLessonOp,
    UpdateModuleOp,
)

NOT_FOUND = "not_found"
DUPLICATE_ID = "duplicate_id"
INVALID_BLOCK = "invalid_block"
INVALID_INDEX = "invalid_index"
INVALID_PAYLOAD = "invalid_payload"

_DRAFT_OP = TypeAdapter(DraftOp)
_OWN_BLOCK_OPS = {"add_block", "update_block"}


class OpError(Exception):
    def __init__(self, index, code):
        self.index = index
        self.code = code
        super().__init__(f"Draft operation {index} failed: {code}")


class _Reject(Exception):
    def __init__(self, code):
        self.code = code


def apply_ops(content, ops):
    """Apply ops in order to a copy of content. Stops at the first op that fails."""
    working = deepcopy(content)
    validated = None
    for index, raw in enumerate(ops):
        op = _parse(index, raw)
        try:
            _HANDLERS[type(op)](working, op)
        except _Reject as reject:
            raise OpError(index, reject.code) from None
        _renumber(working)
        validated = _check_draft(index, working)
    return _normal(validated if validated is not None else CourseInput.model_validate(working))


def _in_block_content(loc, op):
    """True only for the op's own block field or a lesson/module's nested blocks content."""
    if op in _OWN_BLOCK_OPS:
        return len(loc) > 1 and loc[1] == "block"
    if op == "add_lesson":
        return len(loc) > 2 and loc[1] == "lesson" and "blocks" in loc[2:]
    if op == "add_module":
        if not (len(loc) > 3 and loc[1] == "module" and "lessons" in loc[2:]):
            return False
        lesson_part = loc.index("lessons", 2)
        return "blocks" in loc[lesson_part + 1 :]
    return False


def _parse(index, raw):
    try:
        return _DRAFT_OP.validate_python(raw)
    except ValidationError as error:
        op = raw.get("op") if isinstance(raw, dict) else None
        in_block = any(_in_block_content(item["loc"], op) for item in error.errors())
        raise OpError(index, INVALID_BLOCK if in_block else INVALID_PAYLOAD) from None


def _check_draft(index, working):
    """Validate the draft after an op and keep the result: the final save needs that dump."""
    try:
        return CourseInput.model_validate(working)
    except ValidationError as error:
        in_blocks = any("blocks" in item["loc"] for item in error.errors())
        raise OpError(index, INVALID_BLOCK if in_blocks else INVALID_PAYLOAD) from None


def _normal(validated):
    value = validated.model_dump(mode="json", exclude_none=True)
    value["modules"].sort(key=lambda module: module["position"])
    for module in value["modules"]:
        module["lessons"].sort(key=lambda lesson: lesson["position"])
    return value


def _renumber(working):
    for module_position, module in enumerate(working["modules"]):
        module["position"] = module_position
        for lesson_position, lesson in enumerate(module["lessons"]):
            lesson["position"] = lesson_position


def _all_ids(working):
    ids = []
    for module in working["modules"]:
        ids.append(module["id"])
        for lesson in module["lessons"]:
            ids.append(lesson["id"])
            ids.extend(block["id"] for block in lesson["blocks"])
    return ids


def _subtree_ids(item):
    ids = [item["id"]]
    for lesson in item.get("lessons", []):
        ids.append(lesson["id"])
        ids.extend(block["id"] for block in lesson["blocks"])
    ids.extend(block["id"] for block in item.get("blocks", []))
    return ids


def _require_fresh(working, new_ids):
    if len(new_ids) != len(set(new_ids)) or set(new_ids) & set(_all_ids(working)):
        raise _Reject(DUPLICATE_ID)


def _module(working, module_id):
    for module in working["modules"]:
        if module["id"] == str(module_id):
            return module
    raise _Reject(NOT_FOUND)


def _lesson(working, lesson_id):
    for module in working["modules"]:
        for lesson in module["lessons"]:
            if lesson["id"] == str(lesson_id):
                return module, lesson
    raise _Reject(NOT_FOUND)


def _block(working, block_id):
    for module in working["modules"]:
        for lesson in module["lessons"]:
            for position, block in enumerate(lesson["blocks"]):
                if block["id"] == str(block_id):
                    return lesson, position
    raise _Reject(NOT_FOUND)


def _take(siblings, item_id):
    for position, item in enumerate(siblings):
        if item["id"] == str(item_id):
            return siblings.pop(position)
    raise _Reject(NOT_FOUND)


def _place(siblings, index, item):
    if not 0 <= index <= len(siblings):
        raise _Reject(INVALID_INDEX)
    siblings.insert(index, item)


def _update_course(working, op: UpdateCourseOp):
    patch = op.patch.model_dump(mode="json", exclude_unset=True)
    if not patch:
        raise _Reject(INVALID_PAYLOAD)
    working.update(patch)


def _add_module(working, op: AddModuleOp):
    module = op.module.model_dump(mode="json", exclude_none=True)
    _require_fresh(working, _subtree_ids(module))
    _place(working["modules"], op.index, module)


def _update_module(working, op: UpdateModuleOp):
    _module(working, op.id).update(op.patch.model_dump(mode="json", exclude_unset=True))


def _move_module(working, op: MoveModuleOp):
    _place(working["modules"], op.index, _take(working["modules"], op.id))


def _remove_module(working, op: RemoveModuleOp):
    _take(working["modules"], op.id)


def _add_lesson(working, op: AddLessonOp):
    module = _module(working, op.module_id)
    lesson = op.lesson.model_dump(mode="json", exclude_none=True)
    _require_fresh(working, _subtree_ids(lesson))
    _place(module["lessons"], op.index, lesson)


def _update_lesson(working, op: UpdateLessonOp):
    _, lesson = _lesson(working, op.id)
    lesson.update(op.patch.model_dump(mode="json", exclude_unset=True))


def _move_lesson(working, op: MoveLessonOp):
    source, _ = _lesson(working, op.id)
    lesson = _take(source["lessons"], op.id)
    _place(_module(working, op.module_id)["lessons"], op.index, lesson)


def _remove_lesson(working, op: RemoveLessonOp):
    source, _ = _lesson(working, op.id)
    _take(source["lessons"], op.id)


def _add_block(working, op: AddBlockOp):
    _, lesson = _lesson(working, op.lesson_id)
    block = op.block.model_dump(mode="json", exclude_none=True)
    _require_fresh(working, [block["id"]])
    _place(lesson["blocks"], op.index, block)


def _update_block(working, op: UpdateBlockOp):
    lesson, position = _block(working, op.id)
    block = op.block.model_dump(mode="json", exclude_none=True)
    if block["id"] != str(op.id):
        _require_fresh(working, [block["id"]])
    lesson["blocks"][position] = block


def _move_block(working, op: MoveBlockOp):
    lesson, position = _block(working, op.id)
    block = lesson["blocks"].pop(position)
    _, target = _lesson(working, op.lesson_id)
    _place(target["blocks"], op.index, block)


def _remove_block(working, op: RemoveBlockOp):
    lesson, position = _block(working, op.id)
    del lesson["blocks"][position]


_HANDLERS = {
    UpdateCourseOp: _update_course,
    AddModuleOp: _add_module,
    UpdateModuleOp: _update_module,
    MoveModuleOp: _move_module,
    RemoveModuleOp: _remove_module,
    AddLessonOp: _add_lesson,
    UpdateLessonOp: _update_lesson,
    MoveLessonOp: _move_lesson,
    RemoveLessonOp: _remove_lesson,
    AddBlockOp: _add_block,
    UpdateBlockOp: _update_block,
    MoveBlockOp: _move_block,
    RemoveBlockOp: _remove_block,
}
