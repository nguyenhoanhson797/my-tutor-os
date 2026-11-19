from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Level = Literal["beginner", "intermediate", "advanced"]
Visibility = Literal["private", "unlisted", "public"]

MAX_ITEMS = 30


class PathItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    release_id: UUID
    note: str | None = Field(default=None, max_length=500)


class PathCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=20000)
    cover_asset_id: UUID | None = None
    topic: str = Field(default="", max_length=80)
    level: Level = "beginner"
    visibility: Visibility = "private"
    items: list[PathItemInput] = Field(default_factory=list, max_length=MAX_ITEMS)


class PathUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=20000)
    cover_asset_id: UUID | None = None
    topic: str | None = Field(default=None, max_length=80)
    level: Level | None = None
    visibility: Visibility | None = None
    items: list[PathItemInput] | None = Field(default=None, max_length=MAX_ITEMS)
