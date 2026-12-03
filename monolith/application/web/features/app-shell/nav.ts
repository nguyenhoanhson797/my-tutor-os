import {
  canAuthor,
  type UiContextMode,
  type UiContextView,
} from "@/shared/contracts/ui-context";

/**
 * The shell navigation, compiled from `ui/context` — never from role names.
 *
 * Three top-level destinations: Learn, Marketplace and Account.
 *  - Learn holds the compiled Learn sections. Authoring is an edit mode of the
 *    courses and paths you own, not a place of its own: the compiled Create
 *    mode only switches the Create and Edit buttons on (`canAuthor`).
 *  - Marketplace is the compiled Discover mode.
 *  - Account is the user's menu: notifications, settings, workspaces, language,
 *    the operator entry and sign-out.
 * No nav row is ever invented client-side, and an absent mode is absent, not
 * disabled.
 */

export type NavTabKey = "learn" | "marketplace" | "account";

export interface NavLink {
  key: string;
  href: string;
  label: string;
}

export interface NavWorkspace {
  tenantId: string;
  name: string;
  kind: string;
  active: boolean;
}

export interface ShellNav {
  /** The top-level destinations the compiled context grants, in order. */
  tabs: { key: Exclude<NavTabKey, "account">; href: string }[];
  activeTab: NavTabKey;
  /** Learn's destinations: the compiled Learn sections, My tutor first. */
  learn: NavLink[];
  /** True when the server compiled the Create mode: Create and Edit buttons may show. */
  canAuthor: boolean;
  /** Operator entry for the account menu; present only when compiled. */
  operate: NavLink | null;
  workspaces: NavWorkspace[];
  /** True when the visitor has no account; the Account slot shows sign-in actions. */
  anonymous: boolean;
}

/** Route prefixes per top-level destination — navigation state, not capability derivation. */
const MARKETPLACE_ROUTES = [
  "/discover",
  "/courses",
  "/creators",
  "/paths",
  "/collections",
  "/search",
];
const ACCOUNT_ROUTES = [
  "/settings",
  "/account",
  "/notifications",
  "/workspaces",
  "/course-packages",
  "/operator",
  "/platform-admin",
];

/**
 * Pages that belong to a compiled section without being one themselves: the
 * planner, goals and plans are today's agenda, so My tutor marks them, and the
 * path and course editors are the edit mode of My Paths and My Courses.
 * Longer prefixes come first: the first match wins.
 */
const SECTION_ALIASES: Record<string, string> = {
  "/learn/planner": "/learn/today",
  "/goals": "/learn/today",
  "/plans": "/learn/today",
  "/create/paths": "/learn/paths",
  "/create": "/learn/courses",
};

function resolveAlias(pathname: string | null): string | null {
  if (!pathname) return pathname;
  const path = routePath(pathname);
  const alias = Object.keys(SECTION_ALIASES).find(prefix => underRoute(path, [prefix]));
  return alias ? SECTION_ALIASES[alias] : pathname;
}

function routePath(pathname: string): string {
  return pathname.split("?")[0].split("#")[0];
}

function underRoute(path: string, prefixes: string[]): boolean {
  return prefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

/** Which top-level destination a route belongs to; Learn is the default home. */
export function activeTabFor(pathname: string | null): NavTabKey {
  if (!pathname) return "learn";
  const path = routePath(pathname);
  if (underRoute(path, MARKETPLACE_ROUTES)) return "marketplace";
  if (underRoute(path, ACCOUNT_ROUTES)) return "account";
  return "learn";
}

function links(mode: UiContextMode | undefined): NavLink[] {
  return (mode?.sections ?? []).map(section => ({
    key: `${mode?.key ?? "mode"}:${section.key}`,
    href: section.href,
    label: section.label,
  }));
}

/** The nav for a signed-in actor, straight from the compiled context. */
export function navFromContext(context: UiContextView, pathname: string | null): ShellNav {
  const mode = (key: string) => context.modes.find(candidate => candidate.key === key);
  const learn = links(mode("learn"));
  const marketplace = links(mode("discover"));
  const operate = links(mode("operate"))[0] ?? null;
  const tabs: ShellNav["tabs"] = [];
  if (learn[0]) tabs.push({ key: "learn", href: learn[0].href });
  if (marketplace[0]) tabs.push({ key: "marketplace", href: marketplace[0].href });
  return {
    tabs,
    activeTab: activeTabFor(pathname),
    learn,
    canAuthor: canAuthor(context),
    operate,
    workspaces: context.memberships.map(member => ({
      tenantId: member.tenant_id,
      name: member.name,
      kind: member.kind,
      active: member.tenant_id === context.tenant.id,
    })),
    anonymous: false,
  };
}

/**
 * The signed-out nav: the public catalog only. No context is read and no
 * capability is guessed — Marketplace is public, everything else needs a session.
 */
export function anonymousNav(): ShellNav {
  return {
    tabs: [{ key: "marketplace", href: "/discover" }],
    activeTab: "marketplace",
    learn: [],
    canAuthor: false,
    operate: null,
    workspaces: [],
    anonymous: true,
  };
}

/** Active on the exact path (or its subtree). */
export function isNavActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  const path = routePath(href);
  const current = routePath(pathname);
  return current === path || current.startsWith(`${path}/`);
}

/**
 * The one link that marks the current page: the longest matching href, after the
 * edit-mode aliases, so that `/create/paths/<id>` marks My Paths.
 */
export function activeLinkKey(pathname: string | null, candidates: NavLink[]): string | null {
  const effective = resolveAlias(pathname);
  let best: NavLink | null = null;
  for (const link of candidates) {
    if (!isNavActive(effective, link.href)) continue;
    if (!best || routePath(link.href).length > routePath(best.href).length) best = link;
  }
  return best?.key ?? null;
}

/** Market routes an anonymous visitor may open without a context. */
export function isPublicDiscoverPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return underRoute(routePath(pathname), MARKETPLACE_ROUTES);
}
