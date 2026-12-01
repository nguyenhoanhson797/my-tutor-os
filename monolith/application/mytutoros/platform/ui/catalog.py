"""Server-owned UI catalogs for GET /ui/context.

The shell renders modes, sections, labels and absence facts from these tables;
the client never derives a capability from a role name and never invents a nav
row. Source of truth for composition: `.domain-ui-plan/01-scope.md` (slots) and
`09-context-contract.md` (response shape). A mode with no readable section is
omitted by the service, never rendered disabled.
"""

SCHEMA_VERSION = 1
# Bump when the compiled rail or section set changes, so clients holding an old
# etag revalidate and receive the new catalog instead of a 304.
CATALOG_REVISION = 4
CONTEXT_TTL_SECONDS = 60

# UI-facing agent task states, mirrored by the conversation surface. The gateway
# owns availability; this list only names the states the UI can render.
AGENT_STATES = ("ready", "working", "needs_review", "failed")

# Explicit negative facts. The UI asserts absence against this list in tests
# instead of inferring it from a missing field.
UNSUPPORTED = (
    {"key": "commerce", "reason": "not_implemented"},
    {"key": "roster", "reason": "not_implemented"},
    {"key": "bulk_assign", "reason": "not_implemented"},
    {"key": "forced_upgrade", "reason": "not_implemented"},
    {"key": "course_review_state", "reason": "not_compiled"},
    {"key": "per_preset_completion", "reason": "not_compiled"},
    {"key": "anonymous_preview", "reason": "not_compiled"},
    {"key": "notification_preferences", "reason": "not_implemented"},
)

# Singular/plural for every entity a profile may name. No client pluralization.
LABELS = {
    "course": {"one": "Course", "other": "Courses"},
    "module": {"one": "Module", "other": "Modules"},
    "lesson": {"one": "Lesson", "other": "Lessons"},
    "path": {"one": "Path", "other": "Paths"},
    "plan": {"one": "Plan", "other": "Plans"},
    "listing": {"one": "Listing", "other": "Listings"},
}

# Sections per mode, in fixed slot order (01-scope.md). `population` names the
# compiled read a view consumes, so a section without its read is never listed.
# Learn is My tutor, My Courses, Paths and Progress. Planner and the Companion are
# not sections: the agent home on My tutor replaces the Companion.
LEARN_SECTIONS = (
    {"key": "today", "label": "My tutor", "href": "/learn/today", "population": "today"},
    {
        "key": "courses",
        "label": "My Courses",
        "href": "/learn/courses",
        "population": "my_enrollments",
    },
    {
        "key": "paths",
        "label": "My Paths",
        "href": "/learn/paths",
        "population": "my_enrollments",
    },
    {
        "key": "progress",
        "label": "Progress",
        "href": "/learn/progress",
        "population": "my_enrollments",
    },
)

# Organization views occupy the Work slot for organization tenants; they are not
# a fifth mode. Only compiled with the manage capability (aggregate report read).
ORGANIZATION_SECTION = {
    "key": "organization",
    "label": "Organization",
    "href": "/organizations",
    "population": "organization",
}

CREATE_SECTIONS = (
    {"key": "studio", "label": "Studio", "href": "/create", "population": "my_drafts"},
    {
        "key": "paths",
        "label": "Path Builder",
        "href": "/create/paths",
        "population": "my_authored_paths",
    },
)

DISCOVER_SECTIONS = (
    {"key": "explore", "label": "Explore", "href": "/discover", "population": "approved_listings"},
)

OPERATE_SECTIONS = (
    {"key": "queue", "label": "Queue", "href": "/operator", "population": "moderation_queue"},
)
