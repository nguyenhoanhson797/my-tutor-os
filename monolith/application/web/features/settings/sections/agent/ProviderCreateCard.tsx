"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "@/shared/ui";
import type { ProviderProfile, ProviderProfileInput } from "@/lib/agent-settings";
import { AddProviderWizard } from "./AddProviderWizard";

/**
 * The one way to add a provider: a single row at the end of the list that opens the three-step
 * Add provider flow.
 */
export function ProviderCreateCard({
  canEdit,
  onCreate,
}: {
  canEdit: boolean;
  onCreate: (input: ProviderProfileInput) => Promise<ProviderProfile>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const permissionReason = canEdit
    ? null
    : t("You do not have permission to change this setting.");

  return (
    <>
      <li data-create-provider="true">
        <Tooltip label={permissionReason ?? t("Add provider")} suppressed={permissionReason === null}>
          <button
            type="button"
            disabled={permissionReason !== null}
            onClick={() => setOpen(true)}
            className="flex w-full items-center gap-2.5 rounded-card border border-dashed border-border px-3 py-2.5 text-left text-size-sm font-label text-foreground outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span
              aria-hidden
              className="flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-muted"
            >
              <Plus size={16} />
            </span>
            {t("Add provider")}
          </button>
        </Tooltip>
      </li>

      <AddProviderWizard
        open={open}
        canEdit={canEdit}
        onClose={() => setOpen(false)}
        onCreate={onCreate}
      />
    </>
  );
}

export default ProviderCreateCard;
