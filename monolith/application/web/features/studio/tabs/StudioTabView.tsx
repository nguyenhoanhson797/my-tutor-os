"use client";

import dynamic from "next/dynamic";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/shared/ui";
import type { StudioTab } from "@/features/studio/tabs";
import { CourseTab } from "./CourseTab";
import { PreviewTab } from "./PreviewTab";
import { SettingsTab } from "./SettingsTab";

/**
 * The builder is the only studio surface that runs BlockNote, the drag stack
 * (dnd-kit), the content palette, the outline and the inspector. Loaded
 * statically it sat in every studio tab's import graph, so Course, Settings and
 * Preview shipped the whole editor for a screen that never draws it (item 474
 * PR-B). It is fetched on the Builder tab only.
 *
 * `ssr: false` because the whole builder is a browser surface: DndContext needs
 * a window and the canvas measures the viewport, so there is nothing to
 * pre-render. Course, Settings and Preview stay static and are the studio's
 * first paint; nothing of theirs is hidden behind a chunk.
 */
const BuilderTab = dynamic(() => import("./BuilderTab").then(module => module.BuilderTab), {
  ssr: false,
  loading: () => <StudioTabLoading />,
});

/** The existing "Loading…" copy, announced while the builder chunk arrives. */
function StudioTabLoading() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className="flex min-h-0 flex-1 items-start p-card">
      <span role="status" className="sr-only">
        {t("Loading…")}
      </span>
      <Skeleton className="h-40 w-full rounded-card" />
    </div>
  );
}

export function StudioTabView({ tab }: { tab: StudioTab }) {
  const { t } = useTranslation();
  switch (tab) {
    case "course":
      return <CourseTab />;
    case "builder":
      return <BuilderTab />;
    case "settings":
      return <SettingsTab />;
    case "preview":
      return <PreviewTab />;
    default:
      return <p>{t("This tab is not available.")}</p>;
  }
}
