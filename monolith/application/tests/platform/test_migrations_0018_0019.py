"""Migrations 0018 (curation) and 0019 (paths): chain, backfill, and real downgrade.

The upgrade is exercised on a schema stamped at 0017 with the path columns removed, which is
the state a database created before these revisions is in. 0007 builds the catalog table from
the live model, so a fresh chain already carries the 0019 columns; the migration must tolerate
both shapes.
"""

import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
import sqlalchemy as sa
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

LISTINGS = "platform_catalog_listings"
CURATION_TABLES = {
    "platform_organization_profiles",
    "platform_catalog_featured",
    "platform_catalog_collections",
    "platform_catalog_collection_items",
    "platform_catalog_curation_audit",
}
PATH_TABLES = {
    "platform_learning_paths",
    "platform_learning_path_items",
    "platform_learning_path_follows",
}


def _drop_column_if_present(connection, table, name):
    columns = {column["name"] for column in inspect(connection).get_columns(table)}
    if name in columns:
        connection.execute(text(f'ALTER TABLE "{table}" DROP COLUMN "{name}"'))


def test_0018_and_0019_chain_from_0017_with_one_head():
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    scripts = ScriptDirectory.from_config(config)
    # The head comes from the script directory, so adding a migration never breaks this test.
    # get_current_head raises if the chain forks, which is the one-head assertion.
    head = scripts.get_current_head()
    assert scripts.get_heads() == [head]
    assert (
        ScriptDirectory.from_config(config).get_revision("0019_learning_paths").down_revision
        == "0018_catalog_curation"
    )
    assert (
        ScriptDirectory.from_config(config).get_revision("0018_catalog_curation").down_revision
        == "0017_catalog_listing_fields"
    )


@pytest.mark.integration
def test_0018_and_0019_upgrade_and_downgrade_on_a_real_database():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url or not os.environ.get("PLATFORM_DATABASE_URL"):
        pytest.skip("Explicit PostgreSQL test and platform database URLs required")
    schema = "migration_0019_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            config.attributes["connection"] = connection
            command.upgrade(config, "0017_catalog_listing_fields")
            # Simulate a database stamped at 0017 before the model grew the path columns.
            _drop_column_if_present(connection, LISTINGS, "kind")
            _drop_column_if_present(connection, LISTINGS, "path_id")
            connection.execute(
                text(f'ALTER TABLE "{LISTINGS}" ALTER COLUMN release_id SET NOT NULL')
            )

            user_id, course_id, release_id, listing_id = (
                uuid4(),
                uuid4(),
                uuid4(),
                uuid4(),
            )
            connection.execute(
                text(
                    "INSERT INTO platform_users "
                    "(id, email, display_name, password_hash, email_verified, is_operator, "
                    "disabled, created_at) VALUES "
                    "(:id, :email, 'Owner', 'hash', true, false, false, now())"
                ),
                {"id": user_id, "email": f"{user_id.hex}@example.test"},
            )
            connection.execute(
                text(
                    "INSERT INTO platform_courses "
                    "(id, tenant_id, owner_id, revision, title, description, topic, level, "
                    "language, visibility, content, imported, created_at, updated_at) VALUES "
                    "(:id, :tenant, :owner, 1, 'Course', '', '', 'beginner', 'en', 'private', "
                    "CAST('{}' AS jsonb), false, now(), now())"
                ),
                {"id": course_id, "tenant": uuid4(), "owner": user_id},
            )
            connection.execute(
                text(
                    "INSERT INTO platform_course_releases "
                    "(id, course_id, tenant_id, owner_id, release_number, draft_revision, "
                    "content_hash, snapshot, published_at) VALUES "
                    "(:id, :course, :tenant, :owner, 1, 1, :hash, "
                    "CAST(:snapshot AS jsonb), now())"
                ),
                {
                    "id": release_id,
                    "course": course_id,
                    "tenant": uuid4(),
                    "owner": user_id,
                    "hash": "a" * 64,
                    "snapshot": '{"title": "Course", "description": "", "modules": []}',
                },
            )
            connection.execute(
                text(
                    f"INSERT INTO {LISTINGS} "
                    "(id, release_id, tenant_id, creator_id, title, description, category, "
                    "language, state, module_count, lesson_count, assessment_count, rating_count, "
                    "created_at, updated_at) VALUES "
                    "(:id, :release, :tenant, :creator, 'Course listing', '', 'math', 'en', "
                    "'approved', 0, 0, 0, 0, now(), now())"
                ),
                {
                    "id": listing_id,
                    "release": release_id,
                    "tenant": uuid4(),
                    "creator": user_id,
                },
            )

            command.upgrade(config, "0019_learning_paths")
            columns = {
                column["name"]: column for column in inspect(connection).get_columns(LISTINGS)
            }
            assert columns["kind"]["nullable"] is False
            assert columns["path_id"]["nullable"] is True
            assert columns["release_id"]["nullable"] is True
            tables = set(inspect(connection).get_table_names(schema=schema))
            assert CURATION_TABLES <= tables
            assert PATH_TABLES <= tables
            kind, path_id = connection.execute(
                text(f"SELECT kind, path_id FROM {LISTINGS} WHERE id = :id"), {"id": listing_id}
            ).one()
            assert kind == "course" and path_id is None

            # A path listing and every dependent row must be removed by the downgrade.
            path_id = uuid4()
            path_listing_id = uuid4()
            report_id = uuid4()
            collection_id = uuid4()
            connection.execute(
                text(
                    "INSERT INTO platform_learning_paths "
                    "(id, tenant_id, owner_id, title, description, topic, level, visibility, "
                    "revision, created_at, updated_at) VALUES "
                    "(:id, :tenant, :owner, 'Path', '', '', 'beginner', 'public', 1, now(), now())"
                ),
                {"id": path_id, "tenant": uuid4(), "owner": user_id},
            )
            connection.execute(
                text(
                    f"INSERT INTO {LISTINGS} "
                    "(id, release_id, path_id, kind, tenant_id, creator_id, title, description, "
                    "category, language, state, module_count, lesson_count, assessment_count, "
                    "rating_count, created_at, updated_at) VALUES "
                    "(:id, NULL, :path, 'path', :tenant, :creator, 'Path listing', '', 'math', "
                    "'en', 'approved', 0, 0, 0, 0, now(), now())"
                ),
                {
                    "id": path_listing_id,
                    "path": path_id,
                    "tenant": uuid4(),
                    "creator": user_id,
                },
            )
            connection.execute(
                text(
                    "INSERT INTO platform_moderation_reports "
                    "(id, listing_id, reporter_id, tenant_id, reason, description, state, "
                    "created_at) VALUES "
                    "(:id, :listing, :reporter, :tenant, 'other', 'Report', 'open', now())"
                ),
                {
                    "id": report_id,
                    "listing": path_listing_id,
                    "reporter": user_id,
                    "tenant": uuid4(),
                },
            )
            connection.execute(
                text(
                    "INSERT INTO platform_catalog_collections "
                    "(id, slug, title, description, published, position, created_by, created_at, "
                    "updated_at) VALUES "
                    "(:id, 'curated', 'Curated', '', false, 0, :creator, now(), now())"
                ),
                {"id": collection_id, "creator": user_id},
            )
            connection.execute(
                text(
                    "INSERT INTO platform_catalog_collection_items "
                    "(id, collection_id, listing_id, position) VALUES "
                    "(:id, :collection, :listing, 0)"
                ),
                {"id": uuid4(), "collection": collection_id, "listing": path_listing_id},
            )

            command.downgrade(config, "0017_catalog_listing_fields")
            tables = set(inspect(connection).get_table_names(schema=schema))
            assert CURATION_TABLES.isdisjoint(tables)
            assert PATH_TABLES.isdisjoint(tables)
            columns = {
                column["name"]: column for column in inspect(connection).get_columns(LISTINGS)
            }
            assert "kind" not in columns and "path_id" not in columns
            assert columns["release_id"]["nullable"] is False
            assert connection.scalar(text("SELECT count(*) FROM platform_moderation_reports")) == 0
            remaining = connection.execute(text(f"SELECT id FROM {LISTINGS}")).scalars().all()
            assert remaining == [listing_id]
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
