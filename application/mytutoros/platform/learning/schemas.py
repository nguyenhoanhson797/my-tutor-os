from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EnrollInput(Input):
    release_id: UUID


class AttemptInput(Input):
    lesson_id: UUID
    block_id: UUID
    response: dict


class ProgressInput(Input):
    lesson_id: UUID
    completed_block_ids: list[UUID] = Field(max_length=1000)
    resume_block_id: UUID | None = None
    practice_state: dict[UUID, dict[UUID, Literal["again", "unsure", "confident"]]] = Field(
        default_factory=dict, max_length=1000
    )


class NoteInput(Input):
    text: str = Field(default="", max_length=50000)
    reflection: str = Field(default="", max_length=50000)
    bookmarked: StrictBool = False


class UpgradeInput(Input):
    release_id: UUID
    mapping: dict[UUID, UUID]
