import sqlite3
from uuid import uuid4

import pytest

from mytutoros.platform.operations.workspace import WorkspaceLifecycle
from mytutoros.services.session.sqlite_store import SQLiteSessionStore


def test_actual_sdk_sqlite_schema_projection_excludes_runtime_authority(tmp_path):
    tenant, subject = uuid4(), uuid4()
    root = tmp_path / tenant.hex / subject.hex
    root.mkdir(parents=True)
    path = root / "sessions.sqlite3"
    SQLiteSessionStore(db_path=path)
    with sqlite3.connect(path) as connection:
        connection.execute(
            "INSERT INTO sessions (id,title,created_at,updated_at,preferences_json) VALUES ('s','Synthetic conversation',1,1,'{\"api_key\":\"synthetic-secret\"}')"
        )
        connection.execute(
            "INSERT INTO messages (session_id,role,content,created_at,metadata_json) VALUES ('s','user','Synthetic learner message',1,'{\"provider_token\":\"synthetic-secret\"}')"
        )
        connection.execute(
            "INSERT INTO turns (id,session_id,created_at,updated_at,owner_id,error) VALUES ('t','s',1,1,'private-runtime-owner','synthetic-secret')"
        )
    result = WorkspaceLifecycle(tmp_path).export_subject(subject)
    value = str(result)
    assert "Synthetic learner message" in value
    assert "synthetic-secret" not in value and "private-runtime-owner" not in value
    assert "preferences_json" not in value and "metadata_json" not in value


def test_unknown_sdk_sqlite_schema_fails_closed(tmp_path):
    tenant, subject = uuid4(), uuid4()
    root = tmp_path / tenant.hex / subject.hex
    root.mkdir(parents=True)
    with sqlite3.connect(root / "unknown.db") as connection:
        connection.execute("CREATE TABLE credentials (secret text)")
    with pytest.raises(RuntimeError, match="Unsupported"):
        WorkspaceLifecycle(tmp_path).export_subject(subject)
