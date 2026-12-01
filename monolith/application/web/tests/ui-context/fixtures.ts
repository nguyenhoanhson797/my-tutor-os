import type { UiContextView } from "@/shared/contracts/ui-context";

/**
 * A compiled shell context matching the backend's `GET /ui/context` response
 * (mytutoros/platform/ui). Tests vary only the capability flags the server
 * compiles; the section lists mirror catalog.py so a drift on either side
 * fails loudly.
 */

export interface ContextOverrides {
  role?: string;
  tenantKind?: "personal" | "organization";
  create?: boolean;
  publish?: boolean;
  operate?: boolean;
  orgManage?: boolean;
  agentAvailable?: boolean;
  emailVerified?: boolean;
}

function sectionsFor(kind: "learn" | "create" | "discover" | "operate", orgManage: boolean) {
  // Mirrors LEARN_SECTIONS in catalog.py: Today, My Courses, My Paths, Progress.
  const learn = [
    { key: "today", label: "My tutor", href: "/learn/today", population: "today" },
    { key: "courses", label: "My Courses", href: "/learn/courses", population: "my_enrollments" },
    { key: "paths", label: "My Paths", href: "/learn/paths", population: "my_enrollments" },
    { key: "progress", label: "Progress", href: "/learn/progress", population: "my_enrollments" },
  ];
  if (orgManage) {
    learn.push({ key: "organization", label: "Organization", href: "/organizations", population: "organization" });
  }
  if (kind === "learn") return learn;
  if (kind === "create") {
    return [
      { key: "studio", label: "Studio", href: "/create", population: "my_drafts" },
      { key: "paths", label: "Path Builder", href: "/create/paths", population: "my_authored_paths" },
    ];
  }
  if (kind === "discover") {
    return [{ key: "explore", label: "Explore", href: "/discover", population: "approved_listings" }];
  }
  return [{ key: "queue", label: "Queue", href: "/operator", population: "moderation_queue" }];
}

export function uiContext(overrides: ContextOverrides = {}): UiContextView {
  const {
    role = "owner",
    tenantKind = "personal",
    create = true,
    publish = true,
    operate = false,
    orgManage = false,
    agentAvailable = false,
    emailVerified = true,
  } = overrides;
  const modes: UiContextView["modes"] = [
    { key: "learn", label: "Learn", sections: sectionsFor("learn", orgManage) },
  ];
  if (create) {
    modes.push({ key: "create", label: "Create", sections: sectionsFor("create", orgManage) });
  }
  modes.push({ key: "discover", label: "Discover", sections: sectionsFor("discover", orgManage) });
  if (operate) {
    modes.push({ key: "operate", label: "Operate", sections: sectionsFor("operate", orgManage) });
  }
  return {
    schema_version: 1,
    as_of: "2026-11-06T09:30:00Z",
    etag: "ctx-test",
    ttl_seconds: 60,
    actor: {
      user_id: "user-1",
      display_name: "Learner",
      email_verified: emailVerified,
      is_operator: operate,
    },
    tenant: { id: "tenant-1", kind: tenantKind, name: tenantKind === "personal" ? "Personal" : "Northwind", role },
    memberships: [
      { tenant_id: "tenant-1", name: tenantKind === "personal" ? "Personal" : "Northwind", kind: tenantKind, role },
    ],
    capabilities: {
      learn: true,
      create,
      publish: create && publish,
      discover: true,
      operate,
      agent: { available: agentAvailable, reason: agentAvailable ? null : "disabled", states: ["ready", "working", "needs_review", "failed"] },
      organization: { library: orgManage, assignments: orgManage, report: orgManage, manage: orgManage },
      catalog: { preview: true, review: "per_listing", report: true },
      commerce_available: false,
    },
    modes,
    labels: { course: { one: "Course", other: "Courses" }, lesson: { one: "Lesson", other: "Lessons" } },
    unsupported: [
      { key: "commerce", reason: "not_implemented" },
      { key: "anonymous_preview", reason: "not_compiled" },
    ],
  };
}
