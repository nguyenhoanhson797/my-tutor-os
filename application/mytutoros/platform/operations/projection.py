"""Versioned safe projections of actual upstream SQLite session state."""

import sqlite3

from mytutoros.platform.operations.inventory import redact

SESSION_COLUMNS = {
    "sessions": (
        "id",
        "title",
        "created_at",
        "updated_at",
        "compressed_summary",
        "summary_up_to_msg_id",
    ),
    "messages": (
        "id",
        "session_id",
        "role",
        "content",
        "capability",
        "created_at",
        "parent_message_id",
    ),
    "turns": (
        "id",
        "session_id",
        "capability",
        "status",
        "created_at",
        "updated_at",
        "finished_at",
        "failure_code",
        "assistant_message_id",
    ),
    "turn_events": ("id", "turn_id", "seq", "type", "stage", "content", "timestamp"),
    "notebook_entries": (
        "id",
        "session_id",
        "question",
        "question_type",
        "user_answer",
        "result",
        "material_title",
        "section_title",
    ),
}


def sqlite_export(path):
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        tables = {
            row[0]
            for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        # Unknown databases cannot be safely projected by guessing their schema.
        if not {"sessions", "messages", "turns", "turn_events"} <= tables:
            raise RuntimeError("Unsupported SDK SQLite export schema")
        result = {}
        for name, allowed in SESSION_COLUMNS.items():
            if name not in tables:
                continue
            columns = {row[1] for row in connection.execute(f'PRAGMA table_info("{name}")')}
            selected = [column for column in allowed if column in columns]
            sql = ",".join(f'"{column}"' for column in selected)
            result[name] = [
                redact(dict(row)) for row in connection.execute(f'SELECT {sql} FROM "{name}"')
            ]
        return result
    finally:
        connection.close()
