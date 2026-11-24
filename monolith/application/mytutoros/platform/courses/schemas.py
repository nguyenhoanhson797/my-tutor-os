"""Authoring schemas for course drafts.

``CourseInput.language`` is capped at 20 characters to match the catalog listing column
(``platform_catalog_listings.language``). The plan described it as an unbounded ``str``; the cap
is the deliberate deviation, recorded here and in the Task 0.4 report.
"""

from typing import Annotated, Any, Literal, Union
from uuid import UUID

from pydantic import Field, model_validator

from mytutoros.platform.content.registry import Block, StrictModel

Level = Literal["beginner", "intermediate", "advanced"]
Visibility = Literal["private", "unlisted", "public"]
Topic = Annotated[str, Field(max_length=40)]


class InstructionMetadata(StrictModel):
    objectives: list[str] = Field(default_factory=list, max_length=100)
    prerequisites: list[UUID] = Field(default_factory=list, max_length=100)
    estimated_minutes: int | None = Field(default=None, ge=1, le=100000)


class LessonInput(InstructionMetadata):
    id: UUID
    title: str = Field(min_length=1, max_length=1000)
    position: int = Field(ge=0)
    difficulty: Level | None = None
    topics: list[Topic] = Field(default_factory=list, max_length=5)
    blocks: list[Block] = Field(default_factory=list, max_length=1000)


class ModuleInput(InstructionMetadata):
    id: UUID
    title: str = Field(min_length=1, max_length=1000)
    position: int = Field(ge=0)
    difficulty: Level | None = None
    lessons: list[LessonInput] = Field(default_factory=list, max_length=1000)


class CourseLicense(StrictModel):
    id: str = Field(default="all-rights-reserved", min_length=1, max_length=100)
    attribution: list[str] = Field(default_factory=list, max_length=100)
    allow_edit: bool = True
    allow_remix: bool = False
    allow_export: bool = False


class AssessmentPolicy(StrictModel):
    max_attempts: int = Field(default=3, ge=1, le=100)
    feedback: Literal["immediate", "after_completion"] = "immediate"


class CourseInput(InstructionMetadata):
    title: str = Field(min_length=1, max_length=1000)
    description: str = Field(default="", max_length=20000)
    cover_asset_id: UUID | None = None
    topic: str = Field(default="", max_length=60)
    level: Level = "beginner"
    language: str = Field(default="en", min_length=1, max_length=20)
    visibility: Visibility = "private"
    modules: list[ModuleInput] = Field(default_factory=list, max_length=1000)
    license: CourseLicense = Field(default_factory=CourseLicense)
    assessment_policy: AssessmentPolicy = Field(default_factory=AssessmentPolicy)

    @model_validator(mode="after")
    def unique_outline(self):
        ids = []
        for siblings in [self.modules, *[module.lessons for module in self.modules]]:
            if len({item.position for item in siblings}) != len(siblings):
                raise ValueError("Duplicate sibling positions")
        for module in self.modules:
            ids.append(module.id)
            for lesson in module.lessons:
                ids.append(lesson.id)
                ids.extend(block.id for block in lesson.blocks)
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate stable content IDs")
        outline = {module.id for module in self.modules}
        outline |= {lesson.id for module in self.modules for lesson in module.lessons}
        referenced = [*self.prerequisites]
        referenced += [item for module in self.modules for item in module.prerequisites]
        referenced += [
            item
            for module in self.modules
            for lesson in module.lessons
            for item in lesson.prerequisites
        ]
        if any(item not in outline for item in referenced):
            raise ValueError("Prerequisite must reference an existing module or lesson")
        return self


class CoursePatch(StrictModel):
    title: str | None = Field(default=None, min_length=1, max_length=1000)
    description: str | None = Field(default=None, max_length=20000)
    cover_asset_id: UUID | None = None
    topic: str | None = Field(default=None, max_length=60)
    level: Level | None = None
    language: str | None = Field(default=None, min_length=1, max_length=20)
    visibility: Visibility | None = None
    modules: list[ModuleInput] | None = None
    objectives: list[str] | None = None
    prerequisites: list[UUID] | None = None
    estimated_minutes: int | None = Field(default=None, ge=1, le=100000)
    license: CourseLicense | None = None
    assessment_policy: AssessmentPolicy | None = None


class MetadataPatch(StrictModel):
    """Fields a module or lesson update may change. Position and children move through their own ops."""

    title: str | None = Field(default=None, min_length=1, max_length=1000)
    objectives: list[str] | None = Field(default=None, max_length=100)
    prerequisites: list[UUID] | None = Field(default=None, max_length=100)
    estimated_minutes: int | None = Field(default=None, ge=1, le=100000)
    difficulty: Level | None = None


class LessonPatch(MetadataPatch):
    topics: list[Topic] | None = Field(default=None, max_length=5)


class CourseMetadataPatch(StrictModel):
    """The course fields an ``update_course`` op may change. Visibility, cover and license are not ops."""

    title: str | None = Field(default=None, min_length=1, max_length=1000)
    description: str | None = Field(default=None, max_length=20000)
    level: Level | None = None


class UpdateCourseOp(StrictModel):
    op: Literal["update_course"]
    patch: CourseMetadataPatch


class AddModuleOp(StrictModel):
    op: Literal["add_module"]
    module: ModuleInput
    index: int


class UpdateModuleOp(StrictModel):
    op: Literal["update_module"]
    id: UUID
    patch: MetadataPatch


class MoveModuleOp(StrictModel):
    op: Literal["move_module"]
    id: UUID
    index: int


class RemoveModuleOp(StrictModel):
    op: Literal["remove_module"]
    id: UUID


class AddLessonOp(StrictModel):
    op: Literal["add_lesson"]
    module_id: UUID
    lesson: LessonInput
    index: int


class UpdateLessonOp(StrictModel):
    op: Literal["update_lesson"]
    id: UUID
    patch: LessonPatch


class MoveLessonOp(StrictModel):
    op: Literal["move_lesson"]
    id: UUID
    module_id: UUID
    index: int


class RemoveLessonOp(StrictModel):
    op: Literal["remove_lesson"]
    id: UUID


class AddBlockOp(StrictModel):
    op: Literal["add_block"]
    lesson_id: UUID
    block: Block
    index: int


class UpdateBlockOp(StrictModel):
    op: Literal["update_block"]
    id: UUID
    block: Block


class MoveBlockOp(StrictModel):
    op: Literal["move_block"]
    id: UUID
    lesson_id: UUID
    index: int


class RemoveBlockOp(StrictModel):
    op: Literal["remove_block"]
    id: UUID


DraftOp = Annotated[
    Union[
        UpdateCourseOp,
        AddModuleOp,
        UpdateModuleOp,
        MoveModuleOp,
        RemoveModuleOp,
        AddLessonOp,
        UpdateLessonOp,
        MoveLessonOp,
        RemoveLessonOp,
        AddBlockOp,
        UpdateBlockOp,
        MoveBlockOp,
        RemoveBlockOp,
    ],
    Field(discriminator="op"),
]


class DraftOpsInput(StrictModel):
    # Ops stay raw here so that a bad op is reported with its index, not as a body error.
    ops: list[dict[str, Any]] = Field(min_length=1, max_length=200)
