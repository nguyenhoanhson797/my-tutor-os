"use client";

import { useEffect } from "react";

import { recordFunnelPageView } from "@/lib/funnel";

/**
 * Reports that this visit reached `screen`, once per mount. A route file renders it, so
 * the screen name is the route the page actually serves — the same string the backend
 * validates as a bare route path.
 */
export function FunnelPageView({ screen }: { screen: string }) {
  useEffect(() => {
    recordFunnelPageView(screen);
  }, [screen]);
  return null;
}
