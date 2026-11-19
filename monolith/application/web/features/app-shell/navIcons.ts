import {
  Building2,
  CalendarCheck,
  LayoutGrid,
  Library,
  Route,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

/** Icons by compiled section key. Only the icon is chosen here; labels and links stay compiled. */
const SECTION_ICONS: Record<string, LucideIcon> = {
  today: CalendarCheck,
  courses: Library,
  paths: Route,
  progress: TrendingUp,
  organization: Building2,
};

/** `linkKey` is `NavLink.key`, `<mode>:<section>`. An unknown section gets a generic icon. */
export function sectionIcon(linkKey: string): LucideIcon {
  const sectionKey = linkKey.slice(linkKey.indexOf(":") + 1);
  return SECTION_ICONS[sectionKey] ?? LayoutGrid;
}
