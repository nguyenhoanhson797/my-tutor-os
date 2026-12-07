"""Per-purpose consent evidence and the data-subject request log.

``platform_consent_records`` keeps one row per consent event. Signup writes one row for each
purpose the person was shown (service delivery, AI tutor, product email, marketplace
publishing) and one for the self-declared "16 or older" confirmation. Each row records the
consent text version the person saw, whether it was granted, when, and when it was withdrawn.
Withdrawal sets ``withdrawn_at``; a row is never deleted, because it is the operator's evidence
of what was agreed (Decree 356/2025 Art. 6(1)-(2): the operator carries the burden of proof).
A partial unique index allows at most one active grant per person and purpose; a later
re-grant is a new row.

The table has no foreign key to ``platform_users``. Account deletion replaces its ``user_id``
with a random token, the terminal-state tokenization ``platform_instruction_dispositions``
already uses (``operations/service.py``). The purposes, versions and timestamps remain; the
link to the person does not. The table is listed in ``EXEMPT`` with that reason. Counsel must
confirm how long this evidence is kept (open question 7 in
``docs/compliance/vn/notices-and-consent.md``).

``platform_rights_requests`` is the clock for a data-subject request: the type, when it was
received, the acknowledgement due date (2 working days) and the completion due date (Decree
356/2025 Art. 5, read in ``notices-and-consent.md`` section 3). It names the person who asked,
so it is personal data and is deleted with the account through the DIRECT inventory. It
holds no content of the request, only the dates and the type.

Downgrade drops both tables. The consent rows cannot be rebuilt from anything else, so a
downgrade is for a rollback that removes the consent gate as well.
"""

from alembic import op
import sqlalchemy as sa

revision = "0042_consent_and_rights"
down_revision = "0041_provider_profiles"
branch_labels = None
depends_on = None

CONSENT = "platform_consent_records"
RIGHTS = "platform_rights_requests"
ACTIVE_GRANT_INDEX = "uq_consent_records_active_grant"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if not _has(bind, CONSENT):
        op.create_table(
            CONSENT,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("user_id", sa.Uuid(), nullable=False),
            sa.Column("purpose", sa.String(40), nullable=False),
            sa.Column("granted", sa.Boolean(), nullable=False),
            sa.Column("text_version", sa.String(80), nullable=False),
            sa.Column("granted_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("withdrawn_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_consent_records_user_id", CONSENT, ["user_id"])
        op.create_index(
            ACTIVE_GRANT_INDEX,
            CONSENT,
            ["user_id", "purpose"],
            unique=True,
            postgresql_where=sa.text("granted AND withdrawn_at IS NULL"),
        )
    if not _has(bind, RIGHTS):
        op.create_table(
            RIGHTS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("request_type", sa.String(30), nullable=False),
            sa.Column("purpose", sa.String(40), nullable=True),
            sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("acknowledge_due_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_rights_requests_user_id", RIGHTS, ["user_id"])


def downgrade():
    bind = op.get_bind()
    if _has(bind, RIGHTS):
        op.drop_table(RIGHTS)
    if _has(bind, CONSENT):
        op.drop_table(CONSENT)
