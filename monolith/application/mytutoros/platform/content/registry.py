from copy import deepcopy
import html
import re
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


_FENCED_CODE = re.compile(r"```.*?(?:```|\Z)", re.S)
_INLINE_CODE = re.compile(r"`[^`\n]*`")


def _prose(value: str) -> str:
    """The markdown with code taken out.

    A fence or an inline span is rendered as code by the markdown renderer, so angle brackets and
    ``data:`` inside it are text, not markup. Scanning them as prose refused every code sample that
    showed JSX, generics or a data URL — which is most of a programming course. The raw value is
    stripped before unescaping, because that is what the renderer sees: an escaped backtick is not
    a fence to it.
    """
    return _INLINE_CODE.sub("", _FENCED_CODE.sub("", value))


def safe_markdown(value: str) -> str:
    decoded = html.unescape(_prose(value))
    if re.search(r"<\s*/?\s*[a-z!]|(?:javascript|vbscript|data)\s*:", decoded, re.I):
        raise ValueError("Unsafe markdown")
    if re.search(r"\]\(\s*(?:https?:)?//", decoded, re.I):
        # Remote images are not an asset authorization boundary.
        if re.search(r"!\[[^\]]*\]\(", decoded):
            raise ValueError("Images must use scoped assets")
    return value


class Heading(StrictModel):
    text: str = Field(min_length=1, max_length=1000)
    level: Literal[2, 3, 4]


class RichText(StrictModel):
    markdown: str = Field(max_length=100000)

    @model_validator(mode="after")
    def safety(self):
        safe_markdown(self.markdown)
        return self


class Callout(RichText):
    title: str | None = Field(default=None, max_length=1000)
    variant: Literal["info", "warning", "success", "definition"]


class Divider(StrictModel):
    """A visual break between sections; it carries no author content."""


class Quote(RichText):
    attribution: str | None = Field(default=None, max_length=500)


class Image(StrictModel):
    asset_id: UUID | None = None
    alt: str = Field(max_length=2000)
    decorative: StrictBool = False
    caption: str | None = None

    @model_validator(mode="after")
    def accessible(self):
        if self.asset_id is not None and not self.decorative and not self.alt.strip():
            raise ValueError("Nondecorative images require alt text")
        return self


class FileEmbed(StrictModel):
    asset_id: UUID | None = None
    title: str = Field(min_length=1, max_length=1000)


class Video(StrictModel):
    asset_id: UUID | None = None
    url: str | None = None
    title: str = Field(min_length=1, max_length=1000)
    transcript: str | None = None
    captions_asset_id: UUID | None = None

    @model_validator(mode="after")
    def source(self):
        if (self.asset_id is None) == (not self.url):
            raise ValueError("Video requires exactly one source")
        if self.url:
            parsed = urlsplit(self.url)
            if (
                parsed.scheme != "https"
                or parsed.hostname
                not in {"www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"}
                or parsed.username
                or parsed.password
                or parsed.port not in (None, 443)
            ):
                raise ValueError("Video source is not allowlisted")
            if (
                not re.fullmatch(r"/(?:embed/[a-zA-Z0-9_-]+|video/[0-9]+)", parsed.path)
                or parsed.query
                or parsed.fragment
            ):
                raise ValueError("Video requires a canonical embed URL")
        return self


class Code(StrictModel):
    code: str = Field(max_length=100000)
    language: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_+#.-]+$")
    caption: str | None = None


class Diagram(StrictModel):
    source: str = Field(max_length=20000)
    format: Literal["mermaid"]
    alt: str = Field(min_length=1, max_length=2000)

    @model_validator(mode="after")
    def safety(self):
        if re.search(
            r"\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?://",
            self.source,
            re.I,
        ):
            # Arrows are safe; literal HTML brackets are not.
            cleaned = re.sub(r"-->|==>|-.->|<-->|<--", "", self.source)
            if re.search(
                r"\b(?:click|href|callback|call|classDef|style|linkStyle)\b|%%\s*\{|<|>|javascript:|https?://",
                cleaned,
                re.I,
            ):
                raise ValueError("Unsafe diagram directives")
        return self


class Option(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=5000)


class SingleAnswer(StrictModel):
    option_id: str


class MultipleAnswer(StrictModel):
    option_ids: list[str] = Field(min_length=1)


class BooleanAnswer(StrictModel):
    value: StrictBool


class BlankAnswer(StrictModel):
    accepted: list[str] = Field(min_length=1, max_length=100)
    case_sensitive: StrictBool
    trim: StrictBool
    collapse_whitespace: StrictBool


class Quiz(StrictModel):
    prompt: str = Field(min_length=1, max_length=20000)
    explanation: str | None = None


class SingleChoice(Quiz):
    options: list[Option] = Field(min_length=2, max_length=100)
    answer: SingleAnswer

    @model_validator(mode="after")
    def consistent(self):
        ids = [option.id for option in self.options]
        if len(ids) != len(set(ids)) or self.answer.option_id not in ids:
            raise ValueError("Invalid choice IDs")
        return self


class MultipleChoice(Quiz):
    options: list[Option] = Field(min_length=2, max_length=100)
    answer: MultipleAnswer
    scoring: Literal["all_or_nothing"]

    @model_validator(mode="after")
    def consistent(self):
        ids = [option.id for option in self.options]
        keys = self.answer.option_ids
        if len(ids) != len(set(ids)) or len(keys) != len(set(keys)) or not set(keys) <= set(ids):
            raise ValueError("Invalid choice IDs")
        return self


class TrueFalse(Quiz):
    answer: BooleanAnswer


class FillBlank(Quiz):
    answer: BlankAnswer


class Card(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    front: str = Field(min_length=1, max_length=10000)
    back: str = Field(min_length=1, max_length=10000)


class Flashcards(StrictModel):
    cards: list[Card] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def consistent(self):
        if len({card.id for card in self.cards}) != len(self.cards):
            raise ValueError("Duplicate card IDs")
        return self


class Reflection(StrictModel):
    prompt: str = Field(min_length=1, max_length=20000)
    placeholder: str | None = None


BLOCK_SCHEMAS = {
    "heading": Heading,
    "rich_text": RichText,
    "callout": Callout,
    "divider": Divider,
    "quote": Quote,
    "image": Image,
    "file_embed": FileEmbed,
    "video": Video,
    "code": Code,
    "diagram": Diagram,
    "quiz.single_choice": SingleChoice,
    "quiz.multiple_choice": MultipleChoice,
    "quiz.true_false": TrueFalse,
    "quiz.fill_blank": FillBlank,
    "flashcards": Flashcards,
    "reflection": Reflection,
}


class Presentation(StrictModel):
    tone: Literal["neutral", "muted", "accent"] | None = None


class CompletionPolicy(StrictModel):
    mode: Literal["view", "answer", "manual"]
    required: StrictBool


class SourceRef(StrictModel):
    source_id: str = Field(min_length=1, max_length=1000)
    anchor: str | None = None


class Block(StrictModel):
    id: UUID
    type: str
    schemaVersion: Literal[1]
    data: dict
    presentation: Presentation | None = None
    completionPolicy: CompletionPolicy | None = None
    sourceRefs: list[SourceRef] | None = None
    visibility: Literal["learner", "instructor"] = "learner"

    @model_validator(mode="after")
    def typed_data(self):
        schema = BLOCK_SCHEMAS.get(self.type)
        if schema is None:
            raise ValueError("Unsupported block type")
        self.data = schema.model_validate(self.data).model_dump(mode="json", exclude_none=True)
        if (
            self.completionPolicy
            and self.completionPolicy.mode == "answer"
            and not self.type.startswith("quiz.")
        ):
            raise ValueError("Answer completion requires an assessment")
        return self


def validate_block(block: dict) -> dict:
    return Block.model_validate(block).model_dump(mode="json", exclude_none=True)


def _strip_keys(value):
    if isinstance(value, dict):
        return {
            key: _strip_keys(item)
            for key, item in value.items()
            if key not in {"answer", "explanation"}
        }
    if isinstance(value, list):
        return [_strip_keys(item) for item in value]
    return deepcopy(value)


def learner_projection(blocks: list[dict]) -> list[dict]:
    return [
        _strip_keys(block) for block in blocks if block.get("visibility", "learner") != "instructor"
    ]


def asset_references(blocks: list[dict]):
    for block in blocks:
        data = block["data"]
        for field in ("asset_id", "captions_asset_id"):
            if data.get(field):
                yield UUID(data[field]), block["type"], field
