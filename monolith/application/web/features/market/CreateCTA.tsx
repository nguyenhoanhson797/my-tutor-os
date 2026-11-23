"use client";

import { useTranslation } from "react-i18next";
import { Sprout } from "lucide-react";

import { Button, Card, IconChip } from "@/shared/ui";

/** Create-your-own CTA from mockup 03. It opens the create dialog in My Courses, which only offers it to creators. */
export function CreateCTA() {
  const { t } = useTranslation();
  return (
    <Card className="border-info-surface bg-info-surface p-5">
      <section aria-labelledby="market-create-heading">
        <IconChip tone="success" size="md" className="bg-card/80">
          <Sprout size={18} />
        </IconChip>
        <h2
          id="market-create-heading"
          className="mt-3 text-sm font-heading text-info-foreground"
        >
          {t("Create and share your own courses")}
        </h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {t("Join our creator community and reach learners around the world.")}
        </p>
        <Button variant="secondary" block href="/learn/courses?new=1" className="mt-3">
          {t("Start creating")}
        </Button>
      </section>
    </Card>
  );
}
