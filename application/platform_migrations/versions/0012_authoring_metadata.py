"""Course authoring metadata: cover, topic, level, language and visibility.

The upgrade backfills the JSON and the new columns with the same normalization: topic and
language are truncated to 60/20 characters (an empty language becomes "en"), and an unknown level
or visibility falls back to "beginner"/"private". Existing valid values are preserved.

Ordering caveat: this revision is an ancestor of 0013_agent_events. A database that was already
stamped at 0013_agent_events, 0016_learner_activity or 0017_catalog_listing_fields before this
revision existed will NOT run this migration on the next ``alembic upgrade head``; Alembic does
not insert an unapplied ancestor of an applied revision. An operator must either replay it with
``alembic stamp 0011_course_invites`` followed by ``alembic upgrade head`` on a database where the
later objects can be recreated, or ship a forward migration that applies the same columns and
backfill. Do not leave such a database silently un-migrated.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0012_authoring_metadata"
down_revision = "0011_course_invites"
branch_labels = None
depends_on = None

DEFAULTS = {"topic": "", "level": "beginner", "language": "en", "visibility": "private"}


def upgrade():
    op.add_column(
        "platform_courses",
        sa.Column("cover_asset_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    for name, value in DEFAULTS.items():
        op.add_column(
            "platform_courses",
            sa.Column(
                name, sa.String(60 if name == "topic" else 20), nullable=False, server_default=value
            ),
        )
    op.create_check_constraint(
        "course_level", "platform_courses", "level IN ('beginner','intermediate','advanced')"
    )
    op.create_check_constraint(
        "course_visibility",
        "platform_courses",
        "visibility IN ('private','unlisted','public')",
    )
    # Normalize the JSON authoring values with the same rules the new schema enforces:
    # topic and language are truncated to their column widths (empty language becomes "en"),
    # while an unknown level or visibility falls back to its default. Columns are copied from
    # the normalized content afterwards, so the two can never disagree and old drafts validate.
    op.execute(
        """
        UPDATE platform_courses
        SET content = jsonb_set(
            jsonb_set(
                jsonb_set(
                    jsonb_set(
                        content,
                        '{topic}',
                        to_jsonb(LEFT(COALESCE(content->>'topic', ''), 60)),
                        true
                    ),
                    '{level}',
                    to_jsonb(
                        CASE
                            WHEN content->>'level' IN ('beginner','intermediate','advanced')
                            THEN content->>'level' ELSE 'beginner'
                        END
                    ),
                    true
                ),
                '{language}',
                to_jsonb(LEFT(COALESCE(NULLIF(content->>'language', ''), 'en'), 20)),
                true
            ),
            '{visibility}',
            to_jsonb(
                CASE
                    WHEN content->>'visibility' IN ('private','unlisted','public')
                    THEN content->>'visibility' ELSE 'private'
                END
            ),
            true
        )
        """
    )
    op.execute(
        """
        UPDATE platform_courses
        SET topic = content->>'topic',
            level = content->>'level',
            language = content->>'language',
            visibility = content->>'visibility'
        """
    )


def downgrade():
    # Old CourseInput uses extra="forbid". Remove every authoring key, including nested
    # module/lesson keys, or the pre-0012 code refuses to read the draft.
    op.execute(
        "UPDATE platform_courses "
        "SET content = content - 'topic' - 'level' - 'language' - 'visibility' "
        "- 'cover_asset_id'"
    )
    op.execute(
        """
        UPDATE platform_courses
        SET content = jsonb_set(
            content,
            '{modules}',
            COALESCE(
                (
                    SELECT jsonb_agg(
                        jsonb_set(
                            m.module - 'difficulty',
                            '{lessons}',
                            COALESCE(
                                (
                                    SELECT jsonb_agg(
                                        l.lesson - 'difficulty' - 'topics' ORDER BY l.ordinality
                                    )
                                    FROM jsonb_array_elements(m.module->'lessons')
                                        WITH ORDINALITY AS l(lesson, ordinality)
                                ),
                                '[]'::jsonb
                            )
                        )
                        ORDER BY m.ordinality
                    )
                    FROM jsonb_array_elements(content->'modules')
                        WITH ORDINALITY AS m(module, ordinality)
                ),
                '[]'::jsonb
            )
        )
        WHERE content ? 'modules'
        """
    )
    op.drop_constraint("course_visibility", "platform_courses", type_="check")
    op.drop_constraint("course_level", "platform_courses", type_="check")
    op.drop_column("platform_courses", "visibility")
    op.drop_column("platform_courses", "language")
    op.drop_column("platform_courses", "level")
    op.drop_column("platform_courses", "topic")
    op.drop_column("platform_courses", "cover_asset_id")
