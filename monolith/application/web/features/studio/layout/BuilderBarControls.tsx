"use client";

import { useTranslation } from "react-i18next";
import { PanelLeftOpen, PanelRightOpen } from "lucide-react";
import { Button, Tooltip } from "@/shared/ui";
import { useBuilderLayout } from "./BuilderLayout";
import { BuilderFocusButton } from "./BuilderFocusButton";

/**
 * The builder's controls in the one studio bar. From 1024px each panel carries
 * its own collapse control, so only focus mode stays here; below it the panels
 * are drawers and the two openers sit beside it. On a phone all three live in
 * the overflow menu, keeping the bar to back, lesson, publish and the menu.
 */
export function BuilderBarControls() {
  const { t } = useTranslation();
  const { outlineOpen, settingsOpen, toggleOutline, toggleSettings } = useBuilderLayout();
  return (
    <>
      <span className="hidden items-center gap-1 sm:flex lg:hidden">
        <Tooltip label={t("Block library")}>
          <Button
            type="text"
            aria-label={outlineOpen ? t("Hide block library") : t("Show block library")}
            aria-expanded={outlineOpen}
            aria-controls={outlineOpen ? "builder-outline" : undefined}
            icon={<PanelLeftOpen className="h-4 w-4" aria-hidden="true" />}
            onClick={toggleOutline}
          />
        </Tooltip>
        <Tooltip label={t("Inspector")}>
          <Button
            type="text"
            aria-label={settingsOpen ? t("Hide inspector") : t("Show inspector")}
            aria-expanded={settingsOpen}
            aria-controls={settingsOpen ? "builder-inspector" : undefined}
            icon={<PanelRightOpen className="h-4 w-4" aria-hidden="true" />}
            onClick={toggleSettings}
          />
        </Tooltip>
      </span>
      <span className="hidden sm:inline-flex">
        <BuilderFocusButton />
      </span>
    </>
  );
}
