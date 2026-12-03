"use client";

import { useTranslation } from "react-i18next";

import { recordFunnelFeedbackClick } from "@/lib/funnel";
import { Button } from "@/shared/ui";

/**
 * The in-product way to reach the people running this deployment.
 *
 * The destination is configuration, not code: set NEXT_PUBLIC_FEEDBACK_URL to a mailto: address or
 * an https form at build time. Only those two schemes are accepted — anything else (javascript:,
 * http:, a bare string) is ignored rather than rendered into an href. With nothing accepted the
 * link renders nothing at all, so a deployment without a chosen channel never shows a dead end.
 */
const ALLOWED_SCHEME = /^(https:|mailto:)/i;

export function feedbackHref(): string {
  const value = process.env.NEXT_PUBLIC_FEEDBACK_URL?.trim() ?? "";
  return ALLOWED_SCHEME.test(value) ? value : "";
}

export function FeedbackLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  const href = feedbackHref();
  if (!href) return null;
  // A form opens in its own tab; a mailto: hands over to the mail client in place.
  const external = /^https:/i.test(href);

  return (
    <Button
      variant="link"
      size="sm"
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      className={className}
      onClick={() => recordFunnelFeedbackClick(window.location.pathname)}
    >
      {t("Send feedback")}
    </Button>
  );
}
