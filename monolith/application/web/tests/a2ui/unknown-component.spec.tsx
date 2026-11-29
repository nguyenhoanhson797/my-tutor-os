import { HttpAgent } from "@ag-ui/client";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import {
  MarkdownSurfaces,
  useGenerativeUIRuntime,
} from "@copilotkit/react-core/v2/generative-ui";
import { getMarkdownSurfaceSource } from "@copilotkit/core/generative-ui";
import { render, screen } from "@testing-library/react";
import { useLayoutEffect, type ComponentProps } from "react";
import { describe, expect, it } from "vitest";

import { MYTUTOROS_A2UI } from "@/shared/a2ui/catalog";

/**
 * The acceptance the catalog plan names: a component we do not draw must render
 * the fallback, never a blank card. There is no server here, so the replies are
 * ingested through the same markdown-surface path a real turn takes.
 */
describe("an unknown component", () => {
  it("renders the fallback instead of a blank surface", async () => {
    renderSurface(
      [
        "Here is your plan.",
        "",
        "```a2ui",
        `{"version":"1.0","createSurface":{"surfaceId":"unknown-surface","components":[{"id":"root","component":"Column","children":["known","mystery"]}]}}`,
        `{"version":"1.0","updateComponents":{"surfaceId":"unknown-surface","components":[{"id":"known","component":"Title","text":"Known title"},{"id":"mystery","component":"NotARealComponent","text":"nope"}]}}`,
        "```",
      ].join("\n"),
      "unknown-message",
    );

    expect(await screen.findByText("Known title")).toBeDefined();
    const alert = await screen.findByRole("alert");
    const text = alert.textContent ?? "";
    expect(text.trim()).not.toBe("");
    expect(text).toMatch(/unknown component|couldn.t display|part of this ui/i);
  });

  it("renders our override for a catalog name", async () => {
    renderSurface(
      [
        "```a2ui",
        `{"version":"1.0","createSurface":{"surfaceId":"button-surface","components":[{"id":"root","component":"Column","children":["start"]}]}}`,
        `{"version":"1.0","updateComponents":{"surfaceId":"button-surface","components":[{"id":"start","component":"Button","label":"Start lesson","variant":"primary"}]}}`,
        "```",
      ].join("\n"),
      "button-message",
    );

    expect(await screen.findByRole("button", { name: "Start lesson" })).toBeDefined();
  });

  it("refuses a name the threat review omits, with the same fallback", async () => {
    // v1 is read-only: TextField is omitted, so a stored surface that asks for
    // it must lose the component and keep the rest, never draw an input.
    renderSurface(
      [
        "```a2ui",
        `{"version":"1.0","createSurface":{"surfaceId":"omitted-surface","components":[{"id":"root","component":"Column","children":["keep","input"]}]}}`,
        `{"version":"1.0","updateComponents":{"surfaceId":"omitted-surface","components":[{"id":"keep","component":"Title","text":"Still shown"},{"id":"input","component":"TextField","label":"Password"}]}}`,
        "```",
      ].join("\n"),
      "omitted-message",
    );

    expect(await screen.findByText("Still shown")).toBeDefined();
    expect(screen.queryByLabelText("Password")).toBeNull();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent ?? "").toMatch(/unknown component|couldn.t display|part of this ui/i);
  });
});

const TEST_AGENTS = {
  test: new HttpAgent({ url: "http://127.0.0.1:1/never-runs" }),
} as unknown as NonNullable<ComponentProps<typeof CopilotKitProvider>["agents__unsafe_dev_only"]>;

function FixedSurface({ content, messageId }: { content: string; messageId: string }) {
  const runtime = useGenerativeUIRuntime();

  useLayoutEffect(() => {
    if (!runtime) return;
    const threadId = runtime.manager.getActiveThread() ?? "a2ui-test";
    runtime.manager.setActiveThread(threadId);
    getMarkdownSurfaceSource(runtime).sync(
      threadId,
      "test",
      [{ id: messageId, role: "assistant", content }],
      { running: false },
    );
  }, [runtime, content, messageId]);

  if (!runtime) return null;
  return <MarkdownSurfaces content={content} messageId={messageId} />;
}

function renderSurface(content: string, messageId: string) {
  return render(
    <CopilotKitProvider
      generativeUI={{ ui: MYTUTOROS_A2UI, transport: "markdown" }}
      agents__unsafe_dev_only={TEST_AGENTS}
      enableInspector={false}
    >
      <FixedSurface content={content} messageId={messageId} />
    </CopilotKitProvider>,
  );
}
