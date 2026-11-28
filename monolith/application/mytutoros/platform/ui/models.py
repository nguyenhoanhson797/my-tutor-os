"""Account-scoped shell preferences.

One row per account, not per device and not per workspace: the theme, color
mode, languages and code-block choices a person made follow them to any browser
they sign in from. A NULL column means "this account never chose", so the
client keeps the value the device already has instead of forcing a default.

The legacy settings service kept the same values in the caller's interface.json;
``/ui/preferences`` is the product API's own home for them.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class UiPreference(Base):
    __tablename__ = "platform_ui_preferences"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    theme: Mapped[str | None] = mapped_column(String(64), nullable=True)
    color_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    response_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    code_block_theme: Mapped[str | None] = mapped_column(String(64), nullable=True)
    code_block_show_line_numbers: Mapped[bool | None] = mapped_column(nullable=True)
    code_block_wrap_long_lines: Mapped[bool | None] = mapped_column(nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
