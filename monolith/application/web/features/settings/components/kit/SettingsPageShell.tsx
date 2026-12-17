"use client";

import { Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SettingsPageHeader } from "@/features/settings/components/shared";
import { Button, StatusChip } from "@/shared/ui";

/**
 * Shared settings page kit: the page shell plus the staged-edit affordances.
 *
 * Staged contract (unchanged): pages edit through `useStagedSettings`, which
 * registers a dirty/save pair with the settings store; the global toolbar
 * saves/applies. This kit only *shows* that state — `isStagedChanged` uses
 * the same JSON comparison the hook uses for its dirty flag, `ChangedBadge`
 * announces the staged-vs-saved delta, and `ResetButton` asks the page to
 * discard back to the saved value (for a `useStagedSettings` page that is
 * setting the staged value to the live one, which clears the dirty flag).
 */

/** True when the staged value differs from the saved one, hook-style. */
export function isStagedChanged<T>(staged: T, saved: T): boolean {
  return JSON.stringify(staged) !== JSON.stringify(saved);
}

/** Badge shown while staged edits differ from what is saved. */
export function ChangedBadge({ changed }: { changed: boolean }) {
  const { t } = useTranslation();
  if (!changed) return null;
  return (
    <StatusChip tone="warning" role="status" aria-label={t("Unsaved changes")}>
      {t("Changed")}
    </StatusChip>
  );
}

/** Discard staged edits back to the saved value. */
export function ResetButton({
  onReset,
  disabled = false,
}: {
  onReset?: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (!onReset) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      icon={<Undo2 size={14} aria-hidden />}
      disabled={disabled}
      onClick={() => onReset()}
      aria-label={t("Reset")}
    >
      {t("Reset")}
    </Button>
  );
}

/**
 * Page shell every settings page (Essentials layer) renders inside: the
 * shared page header, with the Changed badge and Reset on the title row when
 * the page stages its edits. Wraps instead of stacking so a 390px viewport
 * wraps the actions under the title rather than overflowing.
 */
export function SettingsPageShell({
  title,
  description,
  icon,
  tourId,
  changed = false,
  onReset,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /**
   * Optional mark before the title (the AI & Models sparkle). Passed straight
   * to SettingsPageHeader, so a page that already owns an icon keeps it.
   */
  icon?: React.ReactNode;
  tourId?: string;
  /** Staged-vs-saved delta; drives the Changed badge. */
  changed?: boolean;
  /** Discard staged edits to the saved value; omit on immediate-apply pages. */
  onReset?: () => void;
  /** Additional title-row actions, after the badge and Reset. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div data-tour={tourId} className="min-w-0">
      <SettingsPageHeader
        title={title}
        description={description}
        icon={icon}
        actions={
          changed || onReset || actions ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ChangedBadge changed={changed} />
              <ResetButton onReset={onReset} disabled={!changed} />
              {actions}
            </div>
          ) : undefined
        }
      />
      {children}
    </div>
  );
}
