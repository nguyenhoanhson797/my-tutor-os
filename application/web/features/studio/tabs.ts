// Plain module for the studio course tab list. It deliberately carries no
// "use client" directive: the studio route's Server Components
// (app/(studio)/studio/[courseId]/[tab]/page.tsx) import STUDIO_TABS here,
// because importing them from product-shell/StudioShell.tsx (a client module)
// hands the server a client-reference proxy instead of the array, which made
// `STUDIO_TABS.find(...)` throw and crashed every /studio/[courseId]/[tab] page.
export const STUDIO_TABS = [
  { key: "course", label: "Course" },
  { key: "builder", label: "Builder" },
  { key: "settings", label: "Settings" },
  { key: "preview", label: "Preview" },
] as const;

export type StudioTab = (typeof STUDIO_TABS)[number]["key"];
