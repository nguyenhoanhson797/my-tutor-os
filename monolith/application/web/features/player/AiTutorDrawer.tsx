"use client";

import { Drawer } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { TutorDock } from "./TutorDock";

/**
 * The narrow-screen form of the dock. It renders the same dock — same thread,
 * same notes, same anchors — so opening and closing it never loses an answer.
 */
export function AiTutorDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();

  return (
    <Drawer
      title={t("AI Companion")}
      open={open}
      onClose={onClose}
      size="var(--dimension-tutor-drawer)"
      destroyOnHidden
      styles={{ body: { padding: 0, height: "100%" } }}
    >
      <div className="h-full">
        <TutorDock embedded />
      </div>
    </Drawer>
  );
}
