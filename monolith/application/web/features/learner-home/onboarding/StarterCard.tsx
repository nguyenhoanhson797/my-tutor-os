"use client";

import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Card } from "@/shared/ui";

/**
 * Shown on the home for a learner who skipped onboarding, or who had a history before it
 * existed. It opens the same flow.
 */
export function StarterCard({ onStart }: { onStart: () => void }) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-2">
        <Sparkles
          aria-hidden="true"
          size={20}
          className="mt-0.5 shrink-0 text-[color:var(--color-violet)]"
        />
        <div className="min-w-0">
          <h2 className="text-size-base font-heading text-foreground">
            {t("Help your agent get to know you")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Answer a few quick questions and your lessons fit you better. Nothing is saved until you confirm it.")}
          </p>
        </div>
      </div>
      <Button variant="secondary" className="shrink-0" onClick={onStart}>
        {t("Tell me about yourself")}
      </Button>
    </Card>
  );
}
