"use client";

import { useEffect } from "react";
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/ui";

/**
 * The last boundary before Next's bare error page. A route that fails to draw
 * keeps the product's chrome vocabulary and offers the two recoveries that
 * actually work: re-render the segment, or reload the window.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    // The digest is the only safe identifier; the message may carry record data.
    console.error("Route render failed", error.digest ?? "");
  }, [error.digest]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <section
        role="alert"
        className="w-full max-w-md space-y-4 rounded-card border border-border bg-card p-panel text-center shadow-card"
      >
        <CircleAlert className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
        <h1 className="text-xl font-heading text-foreground">{t("Something went wrong")}</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          {t("This screen could not be drawn. Try again, or reload the app.")}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => reset()}>{t("Try again")}</Button>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            {t("Reload")}
          </Button>
        </div>
      </section>
    </div>
  );
}
