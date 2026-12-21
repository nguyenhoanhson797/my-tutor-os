from __future__ import annotations

from datetime import date as CalendarDate
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .content_style import MAX_NOTE_CHARS, NOTE_KEY, STYLE_KEY, STYLES


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Availability(Strict):
    date: CalendarDate
    minutes: int = Field(ge=1, le=1440)


class GoalInput(Strict):
    title: str = Field(min_length=1, max_length=500)
    enrollment_id: UUID
    target_date: CalendarDate
    priority: int = Field(default=1, ge=1, le=5)


class GoalPatch(Strict):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    target_date: CalendarDate | None = None
    priority: int | None = Field(default=None, ge=1, le=5)


class ProposalInput(Strict):
    availability: list[Availability] = Field(default_factory=list, max_length=366)

    @model_validator(mode="after")
    def unique_days(self):
        if len({x.date for x in self.availability}) != len(self.availability):
            raise ValueError("Availability dates must be unique")
        return self


class ProfileInput(ProposalInput):
    preferences: dict[str, str] = Field(default_factory=dict, max_length=20)

    @model_validator(mode="after")
    def valid_content_style(self):
        """The content-style pair is validated here, the one write path for preferences.

        Other keys stay free-form (the planner keeps several unrelated settings in the same
        map); only the pair the agent reads as a prompt block has a closed vocabulary and a
        length cap, so a bad value is a field error rather than text a turn has to defend
        against.
        """
        style = self.preferences.get(STYLE_KEY)
        if style is not None and style not in STYLES:
            raise ValueError(f"Content style must be one of {', '.join(STYLES)}")
        note = self.preferences.get(NOTE_KEY)
        if note is not None and len(note) > MAX_NOTE_CHARS:
            raise ValueError(f"Content style note must be at most {MAX_NOTE_CHARS} characters")
        return self


class PlanEdit(Strict):
    item_index: int = Field(ge=0)
    action: Literal["edit", "skip", "snooze", "reschedule"]
    date: CalendarDate | None = None
    minutes: int | None = Field(default=None, ge=1, le=1440)


class MemoryInput(Strict):
    text: str = Field(min_length=1, max_length=2000)
    category: Literal["profile", "preferences", "scope", "recent"] = "preferences"
    user_confirmed: Literal[True]


class NoteInput(Strict):
    text: str = Field(min_length=1, max_length=2000)


class PreferencesInput(Strict):
    personalization: bool


class Pace(Strict):
    minutes: int = Field(ge=5, le=480)
    # Monday is 0, Sunday is 6.
    weekdays: list[int] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def valid_weekdays(self):
        if len(set(self.weekdays)) != len(self.weekdays) or any(
            not 0 <= day <= 6 for day in self.weekdays
        ):
            raise ValueError("Weekdays must be unique numbers from 0 to 6")
        return self


class LessonSettingsInput(Strict):
    view: Literal["lesson", "tutor"] | None = None
    lead: Literal["lead_every_section", "kick_off_each_lesson", "only_when_asked"] | None = None

    @model_validator(mode="after")
    def one_setting(self):
        if self.view is None and self.lead is None:
            raise ValueError("Choose a view or a lead level")
        return self


class OnboardingInput(Strict):
    state: Literal["done", "skipped"]
    pace: Pace | None = None
    tutor_lead: Literal["lead_every_section", "kick_off_each_lesson", "only_when_asked"] | None = (
        None
    )

    @model_validator(mode="after")
    def skipped_carries_no_answers(self):
        if self.state == "skipped" and (self.pace is not None or self.tutor_lead is not None):
            raise ValueError("A skipped onboarding carries no answers")
        return self
