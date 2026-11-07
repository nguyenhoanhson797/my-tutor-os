import type { UiContextMode, UiContextView } from "@/shared/contracts/ui-context";

/**
 * The rail model, compiled from `ui/context` — never from role names.
 *
 * Grammar (`.domain-ui-plan/01-scope.md`): one shell, four modes, five fixed
 * slots. The rail renders one row per compiled mode, then the active mode's
 * sections. The first section is the mode's landing and renders as the mode row
 * itself (the wireframes show "Learn" leading to Today, then the remaining
 * sections), so a mode never appears twice and no nav row is ever invented
 * client-side. Absent modes are absent, not disabled.
 */

export type RailRowKind = "mode" | "section";

export interface RailItem {
  key: string;
  href: string;
  label: string;
  kind: RailRowKind;
}

export interface RailWorkspace {
  tenantId: string;
  name: string;
  kind: string;
  active: boolean;
}

export interface RailModel {
  modes: RailItem[];
  /** Sections of the active mode, excluding its landing (slot 1). */
  sections: RailItem[];
  workspaces: RailWorkspace[];
  activeModeKey: string;
  /** Creator capability, for the rail's create-course card. */
  canCreate: boolean;
}

/** Route prefixes per mode — navigation state, not capability derivation. */
const MODE_ROUTES: Record<string, string[]> = {
  learn: ["/learn/today", "/learn/planner", "/learn/paths"],
  create: ["/create"],
  discover: ["/discover", "/courses", "/creators", "/paths", "/search"],
  operate: ["/operator", "/platform-admin"],
};

function modeHref(mode: UiContextMode): string {
  return mode.sections[0]?.href ?? "/";
}

function routePath(pathname: string): string {
  return pathname.split("?")[0].split("#")[0];
}

export function activeModeKey(pathname: string | null, modes: UiContextMode[]): string {
  if (!pathname) return modes[0]?.key ?? "learn";
  const path = routePath(pathname);
  for (const mode of modes) {
    const prefixes = [...(MODE_ROUTES[mode.key] ?? []), ...mode.sections.map(section => routePath(section.href))];
    if (prefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`))) {
      return mode.key;
    }
  }
  // Cross-mode surfaces (settings, account) keep the current mode's sections
  // painted rather than jumping the rail to a mode the visitor did not pick.
  return modes[0]?.key ?? "learn";
}

/** The rail for a signed-in actor, straight from the compiled context. */
export function railFromContext(context: UiContextView, pathname: string | null): RailModel {
  const modes = context.modes.map(mode => ({
    key: `mode:${mode.key}`,
    href: modeHref(mode),
    label: mode.label,
    kind: "mode" as const,
  }));
  const activeKey = activeModeKey(pathname, context.modes);
  const active = context.modes.find(mode => mode.key === activeKey) ?? context.modes[0];
  const sections = (active?.sections ?? []).slice(1).map(section => ({
    key: `${active?.key ?? "mode"}:${section.key}`,
    href: section.href,
    label: section.label,
    kind: "section" as const,
  }));
  return {
    modes,
    sections,
    workspaces: context.memberships.map(member => ({
      tenantId: member.tenant_id,
      name: member.name,
      kind: member.kind,
      active: member.tenant_id === context.tenant.id,
    })),
    activeModeKey: active?.key ?? "",
    canCreate: context.capabilities.create,
  };
}

/**
 * The signed-out rail: the public catalog surface only. No context is read and
 * no capability is guessed — Explore is public, everything else needs a session.
 */
export function anonymousRail(): RailModel {
  return {
    modes: [{ key: "mode:discover", href: "/discover", label: "Discover", kind: "mode" }],
    sections: [],
    workspaces: [],
    activeModeKey: "discover",
    canCreate: false,
  };
}

/** Active on the exact path (or its subtree); mode landings match exactly. */
export function isNavActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  const path = href.split("?")[0];
  if (pathname === path) return true;
  return pathname.startsWith(`${path}/`);
}

/** Market routes an anonymous visitor may open without a context. */
export function isPublicDiscoverPath(pathname: string | null): boolean {
  if (!pathname) return false;
  const path = routePath(pathname);
  return MODE_ROUTES.discover.some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}
