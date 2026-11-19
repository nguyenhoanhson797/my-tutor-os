"""Migration 0012: authoring metadata columns, data-safe backfill, full upgrade and downgrade.

Ordering caveat: a database already stamped at 0013_agent_events, 0016_learner_activity or
0017_catalog_listing_fields before this revision existed does not run 0012, because Alembic does
not insert an unapplied ancestor. Replay it with ``alembic stamp 0011_course_invites`` then
``alembic upgrade head``, or ship a forward migration. The migration docstring and the operations
runbook record the same caveat.
"""

import json
import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.courses.schemas import CourseInput
from mytutoros.platform.database import make_engine

NEW_COLUMNS = {"cover_asset_id", "topic", "level", "language", "visibility"}
AUTHORING_KEYS = ("topic", "level", "language", "visibility")


@pytest.mark.integration
def test_0012_adds_authoring_metadata_and_the_full_chain_downgrades():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    # env.py reads PLATFORM_DATABASE_URL even when a connection is provided.
    if not url or not os.environ.get("PLATFORM_DATABASE_URL"):
        pytest.skip("Explicit PostgreSQL test and platform database URLs required")
    schema = "migration_0012_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            config.attributes["connection"] = connection
            command.upgrade(config, "0011_course_invites")
            before = inspect(connection).get_columns("platform_courses", schema=schema)
            assert NEW_COLUMNS.isdisjoint({column["name"] for column in before})

            configured, defaulted, invalid, empty = uuid4(), uuid4(), uuid4(), uuid4()
            cover = str(uuid4())
            _insert_course(
                connection,
                configured,
                {
                    "title": "Algebra",
                    "description": "",
                    "topic": "Algebra",
                    "level": "advanced",
                    "language": "fr",
                    "visibility": "unlisted",
                    "cover_asset_id": cover,
                    "modules": [
                        {
                            "id": str(uuid4()),
                            "title": "First",
                            "position": 0,
                            "difficulty": "intermediate",
                            "lessons": [
                                {
                                    "id": str(uuid4()),
                                    "title": "Intro",
                                    "position": 0,
                                    "difficulty": "advanced",
                                    "topics": ["Fractions"],
                                },
                                {
                                    "id": str(uuid4()),
                                    "title": "Second lesson",
                                    "position": 1,
                                    "topics": [],
                                },
                            ],
                        },
                        {
                            "id": str(uuid4()),
                            "title": "Second",
                            "position": 1,
                            "lessons": [
                                {
                                    "id": str(uuid4()),
                                    "title": "Third",
                                    "position": 0,
                                    "difficulty": "beginner",
                                }
                            ],
                        },
                    ],
                },
            )
            _insert_course(connection, defaulted, {"title": "Defaults", "modules": []})
            _insert_course(
                connection,
                invalid,
                {
                    "title": "Invalid",
                    "topic": "t" * 70,
                    "level": "expert",
                    "language": "l" * 25,
                    "visibility": "shared",
                    "modules": [],
                },
            )
            _insert_course(
                connection,
                empty,
                {
                    "title": "Empty",
                    "topic": "",
                    "level": "",
                    "language": "",
                    "visibility": "",
                    "modules": [],
                },
            )

            command.upgrade(config, "0012_authoring_metadata")
            inspector = inspect(connection)
            after = {column["name"]: column for column in inspector.get_columns("platform_courses")}
            assert NEW_COLUMNS <= set(after)
            assert after["visibility"]["nullable"] is False
            assert after["level"]["nullable"] is False
            checks = {
                constraint["name"]
                for constraint in inspector.get_check_constraints("platform_courses", schema=schema)
            }
            assert any(name.endswith("course_level") for name in checks)
            assert any(name.endswith("course_visibility") for name in checks)

            configured_row = _course_row(connection, configured)
            assert _authoring(configured_row) == {
                "topic": "Algebra",
                "level": "advanced",
                "language": "fr",
                "visibility": "unlisted",
            }
            _assert_content_matches_columns(configured_row)
            CourseInput.model_validate(configured_row["content"])
            assert configured_row["content"]["cover_asset_id"] == cover

            default_row = _course_row(connection, defaulted)
            assert _authoring(default_row) == {
                "topic": "",
                "level": "beginner",
                "language": "en",
                "visibility": "private",
            }
            _assert_content_matches_columns(default_row)
            CourseInput.model_validate(default_row["content"])

            invalid_row = _course_row(connection, invalid)
            assert _authoring(invalid_row) == {
                "topic": "t" * 60,
                "level": "beginner",
                "language": "l" * 20,
                "visibility": "private",
            }
            _assert_content_matches_columns(invalid_row)
            CourseInput.model_validate(invalid_row["content"])

            empty_row = _course_row(connection, empty)
            assert _authoring(empty_row) == {
                "topic": "",
                "level": "beginner",
                "language": "en",
                "visibility": "private",
            }
            _assert_content_matches_columns(empty_row)
            CourseInput.model_validate(empty_row["content"])

            command.downgrade(config, "0011_course_invites")
            assert NEW_COLUMNS.isdisjoint(
                {column["name"] for column in inspect(connection).get_columns("platform_courses")}
            )
            cleaned = _course_row(connection, configured, columns=("content",))
            assert set(cleaned["content"]).isdisjoint({*AUTHORING_KEYS, "cover_asset_id"})
            assert [module["title"] for module in cleaned["content"]["modules"]] == [
                "First",
                "Second",
            ]
            first, second = cleaned["content"]["modules"]
            assert [lesson["title"] for lesson in first["lessons"]] == [
                "Intro",
                "Second lesson",
            ]
            assert [lesson["title"] for lesson in second["lessons"]] == ["Third"]
            for module in cleaned["content"]["modules"]:
                assert "difficulty" not in module
                for lesson in module["lessons"]:
                    assert "difficulty" not in lesson
                    assert "topics" not in lesson

            command.upgrade(config, "head")
            assert NEW_COLUMNS <= {
                column["name"] for column in inspect(connection).get_columns("platform_courses")
            }
            command.downgrade(config, "base")
            assert inspect(connection).get_table_names(schema=schema) == ["alembic_version"]
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()


def _authoring(row):
    return {key: row[key] for key in AUTHORING_KEYS}


def _assert_content_matches_columns(row):
    assert {key: row["content"][key] for key in AUTHORING_KEYS} == _authoring(row)


def _insert_course(connection, course_id, content):
    connection.execute(
        text(
            "INSERT INTO platform_courses "
            "(id, tenant_id, owner_id, revision, title, description, content, imported, "
            "created_at, updated_at) VALUES "
            "(:id, :tenant, :owner, 1, :title, :description, CAST(:content AS jsonb), false, "
            "now(), now())"
        ),
        {
            "id": course_id,
            "tenant": uuid4(),
            "owner": uuid4(),
            "title": content["title"],
            "description": content.get("description", ""),
            "content": json.dumps(content),
        },
    )


def _course_row(
    connection, course_id, columns=("content", "topic", "level", "language", "visibility")
):
    selected = ", ".join(columns)
    row = (
        connection.execute(
            text(f"SELECT {selected} FROM platform_courses WHERE id = :id"), {"id": course_id}
        )
        .mappings()
        .one()
    )
    return dict(row)
