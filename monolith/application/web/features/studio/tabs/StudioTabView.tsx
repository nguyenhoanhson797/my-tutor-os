"use client";

import { useTranslation } from "react-i18next";
import type { StudioTab } from "@/features/studio/tabs";
import { BuilderTab } from "./BuilderTab";
import { CourseTab } from "./CourseTab";
import { PreviewTab } from "./PreviewTab";
import { SettingsTab } from "./SettingsTab";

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
