"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "@/shared/ui";
import type { ProviderProfile, ProviderProfileInput } from "@/lib/agent-settings";
import { AddProviderWizard } from "./AddProviderWizard";

/**
 * The one way to add a provider: the pill in the "Your providers" header, which
 * opens the three-step Add provider flow.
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
      <span data-create-provider="true" className="shrink-0">
        <Tooltip label={permissionReason ?? t("Add provider")} suppressed={permissionReason === null}>
          <button
            type="button"
            disabled={permissionReason !== null}
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-3 py-1.5 text-size-sm font-label text-foreground shadow-control outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={16} aria-hidden />
            {t("Add provider")}
          </button>
        </Tooltip>
      </span>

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
