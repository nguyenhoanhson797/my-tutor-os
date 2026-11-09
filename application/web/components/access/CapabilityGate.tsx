"use client";

import { useModules, moduleRouteAvailable } from "@/hooks/useModules";
import { useTranslation } from "react-i18next";
import { usePathname } from "next/navigation";

import { Button } from "@/shared/ui/antd";
import { capabilityForPath } from "@/lib/capability-routes";

import { RequireCapability } from "./RequireCapability";

/**
 * Route-level gate: derives the required model capability from the current
 * pathname and locks the page when the user lacks it. Mounted once per authed
 * layout group, so direct-URL access to a gated feature is covered too.
 */
export default function CapabilityGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const capability = capabilityForPath(pathname);
  const { modules, error, reload } = useModules();
  const { t } = useTranslation();
  if (error) {
    return (
      <div className="grid min-h-capability-gate place-items-center p-6">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <p className="text-sm text-muted-foreground">
            {t("This page could not be loaded right now.")}
          </p>
          <Button onClick={reload}>{t("Retry")}</Button>
        </div>
      </div>
    );
  }
  if (!modules) {
    return (
      <div
        aria-busy="true"
        className="grid min-h-capability-gate place-items-center p-6 text-sm text-muted-foreground"
      >
        {t("Loading…")}
      </div>
    );
  }
  if (!moduleRouteAvailable(pathname, modules)) {
    return <p className="p-6 text-sm text-muted-foreground">{t("This module is not installed or is disabled.")}</p>;
  }
  return (
    <RequireCapability capability={capability}>{children}</RequireCapability>
  );
}
