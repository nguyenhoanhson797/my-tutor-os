"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarDays,
  Compass,
  Hammer,
  Home,
  Route,
  ShieldCheck,
  Sprout,
  User,
  type LucideIcon,
} from "lucide-react";

import { BrandLogo, filledEdge } from "@/shared/ui";
import { isNavActive, type RailModel } from "./nav";

const RAIL_ICONS: Record<string, LucideIcon> = {
  learn: Home,
  create: Hammer,
  discover: Compass,
  operate: ShieldCheck,
  courses: BookOpen,
  paths: Route,
  planner: CalendarDays,
  progress: BarChart3,
  studio: Hammer,
  organization: Building2,
  queue: ShieldCheck,
  explore: Compass,
};

function BrandRow() {
  const { t } = useTranslation();
  return (
    <Link href="/learn/today" className="mb-6 flex items-center px-1" aria-label={t("MyTutorOS")}>
      <BrandLogo variant="full" height={34} decorative />
    </Link>
  );
}

function RailRow({
  item,
  active,
  onNavigate,
}: {
  item: { key: string; href: string; label: string };
  active: boolean;
  onNavigate?: () => void;
}) {
  const Icon = RAIL_ICONS[item.key.split(":")[1]] ?? Compass;
  return (
    <Link
      key={item.key}
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? `flex h-11 items-center gap-3 rounded-card bg-primary px-2 text-sm font-semibold text-primary-foreground shadow-card ${filledEdge}`
          : "flex h-11 items-center gap-3 rounded-card px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground"
      }
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-control ${
          active ? "bg-primary-foreground/20" : "bg-card text-brand-soft-foreground"
        }`}
      >
        <Icon size={17} strokeWidth={2} aria-hidden />
      </span>
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

function NavLinks({
  rail,
  pathname,
  onNavigate,
}: {
  rail: RailModel;
  pathname: string | null;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const sectionActive = rail.sections.some(section => isNavActive(pathname, section.href));
  return (
    <nav aria-label={t("Product navigation")} className="flex flex-1 flex-col">
      <div className="flex flex-col gap-1">
        {rail.modes.map(mode => (
          <RailRow
            key={mode.key}
            item={mode}
            active={rail.activeModeKey === mode.key.split(":")[1] && !sectionActive && isNavActive(pathname, mode.href)}
            onNavigate={onNavigate}
          />
        ))}
      </div>
      {rail.sections.length > 0 ? (
        <div className="mt-4 flex flex-col gap-1">
          {rail.sections.map(section => (
            <RailRow
              key={section.key}
              item={section}
              active={isNavActive(pathname, section.href)}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ) : null}
    </nav>
  );
}

function WorkspaceGroup({
  rail,
  onSwitchWorkspace,
}: {
  rail: RailModel;
  onSwitchWorkspace?: (tenantId: string) => void;
}) {
  const { t } = useTranslation();
  if (rail.workspaces.length === 0) return null;
  return (
    <div className="mt-4 border-t border-border pt-3">
      <span className="px-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t("Workspace")}
      </span>
      <div className="mt-1 flex flex-col gap-0.5">
        {rail.workspaces.map(workspace => {
          const Icon = workspace.kind === "organization" ? Building2 : User;
          return (
            <button
              key={workspace.tenantId}
              type="button"
              onClick={() => onSwitchWorkspace?.(workspace.tenantId)}
              aria-current={workspace.active ? "true" : undefined}
              className={
                workspace.active
                  ? `flex h-9 items-center gap-2.5 rounded-control bg-card px-3 text-sm font-semibold text-brand-soft-foreground shadow-card ${filledEdge}`
                  : "flex h-9 items-center gap-2.5 rounded-control px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground"
              }
            >
              <Icon size={16} aria-hidden className="shrink-0" />
              <span className="truncate">{workspace.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CreatorPromo() {
  const { t } = useTranslation();
  return (
    <div className="mt-6 rounded-card border border-brand-soft-border bg-card p-4 text-foreground">
      <span className="flex h-8 w-8 items-center justify-center rounded-control bg-brand-soft text-brand-soft-foreground">
        <Sprout size={17} aria-hidden />
      </span>
      <span className="mt-3 block text-sm font-bold">{t("Build your future")}</span>
      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
        {t("Structured courses. Personal AI. Real progress.")}
      </span>
      <Link
        href="/create?new=1"
        className={`mt-3 inline-flex h-8 items-center rounded-control bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-filled transition-colors hover:bg-brand-hover ${filledEdge}`}
      >
        {t("Create course")}
      </Link>
    </div>
  );
}

export interface SidebarProps {
  rail: RailModel;
  onNavigate?: () => void;
  onSwitchWorkspace?: (tenantId: string) => void;
  className?: string;
  /** Hide the creator promo in the narrow drawer when space is tight. */
  showPromo?: boolean;
}

export function Sidebar({
  rail,
  onNavigate,
  onSwitchWorkspace,
  className,
  showPromo = true,
}: SidebarProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  return (
    <aside
      aria-label={t("Product sidebar")}
      className={
        className ??
        "hidden w-[var(--layout-sidebar-width)] shrink-0 flex-col overflow-y-auto border-r border-brand-soft-border bg-brand-soft px-4 py-5 lg:flex"
      }
    >
      <BrandRow />
      <NavLinks rail={rail} pathname={pathname} onNavigate={onNavigate} />
      <WorkspaceGroup rail={rail} onSwitchWorkspace={onSwitchWorkspace} />
      {showPromo && rail.canCreate ? <CreatorPromo /> : null}
    </aside>
  );
}
