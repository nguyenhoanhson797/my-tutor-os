"""Explicit subject inventory. Never export whole identity/session/job rows."""

DIRECT = {
    "platform_goals": "user_id",
    "platform_learning_profiles": "user_id",
    "platform_learning_plans": "user_id",
    "platform_plan_commands": "user_id",
    "platform_memory_preferences": "user_id",
    "platform_memory_facts": "user_id",
    "platform_memory_notes": "user_id",
    "platform_memory_consolidations": "user_id",
    "platform_mastery_evidence": "user_id",
    "platform_learning_commands": "actor_id",
    "platform_package_results": "actor_id",
    "platform_agent_tasks": "user_id",
    # Deleted after the subject's tasks: the conversation row is the durable record of
    # the conversations only their own tasks belong to.
    "platform_agent_conversations": "user_id",
    # Personal per-engine prefs from the AI & Models page go with the account.
    "platform_agent_backend_prefs": "user_id",
    "platform_learning_activity": "learner_id",
    "platform_learning_path_follows": "user_id",
    "platform_notifications": "user_id",
    # The person's own page-level funnel rows are behavioral records of the subject.
    "platform_funnel_events": "user_id",
}
ENROLLMENT_CHILDREN = (
    "platform_learning_notes",
    "platform_learning_attempts",
    "platform_learning_progress",
)
# Draft proposals are children of the tasks that staged them (task_id FK), so they are
# removed by task id before the tasks themselves; their content is also mirrored in the
# exported task output.
TASK_CHILDREN = ("platform_agent_events", "platform_draft_proposals")
# Tables reconcile_subject handles by name, beyond DIRECT and the child tuples above.
RECONCILED = frozenset(
    {
        # Only the member's own rows (scope='user'); workspace and global rows stay with the
        # workspace. The sealed key and its last4 live in the model settings row.
        "platform_agent_model_settings",
        "platform_agent_policy_settings",
        # DELETED for member rows only: the member's own user-scope audit rows are erased with the
        # account (erase_member_audit_rows). Workspace, tenant and global rows stay with the
        # workspace, and the audit table holds no key material or last4.
        "platform_agent_settings_audit",
        # Personal provider profiles: deleted after the member's settings rows, because a
        # settings row can name a profile as its tutor choice (tutor_backend_profile_id FK).
        "platform_provider_profiles",
        # A profile's models cascade from the profile row (ON DELETE CASCADE).
        "platform_provider_models",
        "platform_assets",
        "platform_catalog_listings",
        "platform_catalog_reviews",
        "platform_course_grants",
        "platform_course_invites",
        "platform_external_identities",
        "platform_identity_tokens",
        "platform_imported_asset_licenses",
        "platform_jobs",
        # Personal paths are deleted with the subject; organization paths stay as
        # organization content with the tombstoned author and are quarantined for review.
        "platform_learning_path_items",
        "platform_learning_paths",
        "platform_memberships",
        "platform_moderation_audit",
        "platform_moderation_reports",
        "platform_organization_assignments",
        "platform_organization_group_members",
        "platform_organization_invitations",
        "platform_outbox_events",
        "platform_sessions",
        "platform_share_link_redemptions",
        # The invite row addressed to the subject's email is deleted with the account: a
        # deleted account's address must not stay invited. added_by and consumed_user_id
        # keep attribution through the user tombstone on any operator-added row that
        # outlives the person who added it.
        "platform_signup_allowlist",
    }
)
# Tables that reference users but stay in place on purpose.
EXEMPT = {
    "platform_agent_workspace_skills": (
        "Workspace-owned tutor guidance. added_by keeps attribution through the user "
        "tombstone; the rows belong to the workspace, not to the member who added them."
    ),
    "platform_organization_library": (
        "Organization-owned library. added_by keeps attribution through the user tombstone."
    ),
    "platform_catalog_featured": (
        "Operator-curated featured order. created_by keeps attribution through the tombstone; "
        "the listing it points at is withdrawn separately."
    ),
    "platform_catalog_collections": (
        "Operator-curated collection. created_by keeps attribution through the tombstone; "
        "the approved listings it points at are withdrawn separately."
    ),
    "platform_catalog_collection_items": (
        "Operator-curated ordering rows, reached through catalog listings. No subject data."
    ),
    "platform_catalog_curation_audit": (
        "Durable operator curation history. actor_id keeps attribution through the user "
        "tombstone; rows are immutable and contain no subject content."
    ),
}
# Tables that reference users and await an owner decision before deletion can remove them.
# Learning paths no longer belong here: reconcile_subject deletes personal paths and retains
# organization paths as organization content.
PENDING_DECISION: dict[str, str] = {}
FORBIDDEN_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "token",
        "token_digest",
        "csrf_token",
        "secret",
        "api_key",
        "access_key",
        "secret_key",
        "authorization",
        "cookie",
        "credentials",
        "provider_settings",
    }
)


def redact(value):
    if isinstance(value, dict):
        return {
            key: redact(item)
            for key, item in value.items()
            if not any(word in key.casefold() for word in FORBIDDEN_KEYS)
        }
    if isinstance(value, (list, tuple)):
        return [redact(item) for item in value]
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if hasattr(value, "hex"):
        return str(value)
    return value
