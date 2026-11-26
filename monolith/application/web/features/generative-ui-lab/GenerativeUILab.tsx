"use client";

/* eslint-disable i18n/no-literal-ui-text -- internal lab page, pilot copy only */

import "@copilotkit/react-core/v2/styles.css";
import { CopilotChat, CopilotKitProvider } from "@copilotkit/react-core/v2";
import { standardUI } from "@copilotkit/react-core/v2/generative-ui";

import { A2UI_LAB_THEME } from "./theme";

/**
 * Isolated spike for A2UI 1.0 generative UI with CopilotKit's standard
 * catalog. The real learner chat and lesson surfaces stay on their existing
 * runtime; this page exists only so the experiment can be reviewed.
 */
export function GenerativeUILab() {
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-canvas text-foreground">
      <header className="shrink-0 border-b border-border bg-surface px-4 py-3">
        <h1 className="text-lg font-heading text-foreground">Generative UI lab</h1>
        <p className="text-sm text-muted-foreground">
          A2UI 1.0 rendered with CopilotKit&apos;s standard catalog. Draft spike,
          not part of the learner experience.
        </p>
      </header>
      <main className="min-h-0 flex-1">
        <CopilotKitProvider
          runtimeUrl="/api/copilotkit"
          generativeUI={{ ui: standardUI, theme: A2UI_LAB_THEME }}
        >
          <CopilotChat className="h-full" />
        </CopilotKitProvider>
      </main>
    </div>
  );
}
