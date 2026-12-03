"use client";

/**
 * The agent activity lab: the drawer's only opener in PR A (memo §9).
 *
 * Internal design-review surface, like `/lab/generative-ui`: no product
 * navigation links here, the build compiles it in dev and in a review build that
 * sets `MYTUTOROS_UI_LAB`, and the proxy 404s `/lab/*` otherwise. It mounts the
 * provider with the fixture adapter, so opening the drawer makes no backend call.
 */

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { Button, Card } from "@/shared/ui";
import { AgentActivityProvider, useAgentActivity } from "@/shared/agent-activity/AgentActivityProvider";
import { createFixtureAdapter } from "@/shared/agent-activity/fixture";
import { rowKindOf } from "@/shared/agent-activity/model";
import { useActivityCatalog } from "@/shared/agent-activity/useActivityCatalog";
import type { ActivityMode } from "@/shared/agent-activity/adapter";

function Openers() {
  const { t } = useTranslation("activity");
  const catalogReady = useActivityCatalog();
  const { openActivity } = useAgentActivity();

  const open = (mode: ActivityMode, id: string, preset?: string) =>
    openActivity({ scope: mode === "build" ? "task" : "session", id, mode, preset });

  // The catalog is lazy (item 79, PR A): `t()` in this namespace would echo raw
  // keys before it lands, so the openers wait for it.
  if (!catalogReady) return <Card className="p-card" aria-busy="true" />;

  return (
    <Card className="space-y-4 p-card">
      <div>
        <h2 className="text-heading-4 text-foreground">{t("Open the activity drawer")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("This is a fixture. No backend was called.")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => open("chat", "conv-home-21nov")}>
          {t("chat")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => open("build", "task-build-1", "build")}
        >
          {t("build")}
        </Button>
        <Button variant="secondary" onClick={() => open("teach", "conv-lesson-21nov")}>
          {t("teach")}
        </Button>
        <Button variant="secondary" onClick={() => open("background", "task-long-1")}>
          5,000
        </Button>
      </div>
      <p className="text-size-micro text-muted-foreground">
        {t("The drawer is not mounted on a product surface yet.")}
      </p>
    </Card>
  );
}

export function AgentActivityLab() {
  const adapter = useMemo(() => createFixtureAdapter(rowKindOf, { eventCount: 5_000 }), []);
  return (
    <AgentActivityProvider adapter={adapter}>
      <Openers />
    </AgentActivityProvider>
  );
}
