"""Course validation reaches every registered block schema, and refuses unregistered types."""

from uuid import uuid4

import pytest

from mytutoros.platform.content.registry import BLOCK_SCHEMAS
from mytutoros.platform.courses.service import _validate
from mytutoros.platform.errors import PlatformError


def _course_with_block(block):
    lesson = {"id": str(uuid4()), "title": "Lesson", "position": 0, "blocks": [block]}
    module = {"id": str(uuid4()), "title": "Module", "position": 0, "lessons": [lesson]}
    return {"title": "Coverage", "modules": [module]}


@pytest.mark.parametrize("block_type", sorted(BLOCK_SCHEMAS))
def test_every_registered_block_type_is_checked(block_type):
    # Every schema forbids unknown data keys. Refusal here shows the validator dispatches to it.
    block = {
        "id": str(uuid4()),
        "type": block_type,
        "schemaVersion": 1,
        "data": {"__unexpected__": True},
    }
    with pytest.raises(PlatformError):
        _validate(_course_with_block(block))


def test_unregistered_block_type_is_refused():
    block = {"id": str(uuid4()), "type": "unregistered.kind", "schemaVersion": 1, "data": {}}
    with pytest.raises(PlatformError):
        _validate(_course_with_block(block))
