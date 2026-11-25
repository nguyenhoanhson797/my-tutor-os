"use client";

import { useTranslation } from "react-i18next";
import { Maximize2, Minimize2 } from "lucide-react";
import { Button, Tooltip } from "@/shared/ui";
import { SHORTCUTS } from "@/shared/ui/shortcuts";
import { useBuilderLayout } from "./BuilderLayout";

/** Focus mode toggle for the studio bar. The label stays fixed; aria-pressed carries the state. */
export function BuilderFocusButton() {
  const { t } = useTranslation();
  const { focus, toggleFocus } = useBuilderLayout();
  return (
    <Tooltip label={focus ? t("Exit focus mode") : t("Focus mode")} shortcut={SHORTCUTS.builderFocus}>
      <Button
        type="text"
        aria-label={t("Focus mode")}
        aria-pressed={focus}
        icon={focus ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
        onClick={toggleFocus}
      />
    </Tooltip>
  );
}
