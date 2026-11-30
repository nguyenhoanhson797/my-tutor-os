import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { A2UIChatBoundary, ChatMessageText } from "@/shared/a2ui/chat";

beforeAll(async () => {
  // The first import transforms CopilotKit in the test runner, which can take
  // a minute on a loaded machine. Preload it so the assertions measure the
  // render, not Vite's transform; the boundary still resolves it through its
  // own loader.
  await import("@/shared/a2ui/chat/surface");
}, 120_000);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

/**
 * The chat path with the real catalog and the real renderer: the flag-off
 * state keeps the exact reply text, and an enabled reply draws its ```a2ui
 * fence as a surface instead of a code block. The refused case is the code
 * block, with no control from the fence.
 */

const MESSAGE_ID = "home:1";

const VALID = [
  "Here is your week.",
  "",
  "```a2ui",
  `{"version":"1.0","createSurface":{"surfaceId":"week","components":[{"id":"root","component":"Column","children":["title"]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week","components":[{"id":"title","component":"Title","text":"Week preview"}]}}`,
  "```",
].join("\n");

const OMITTED = [
  "```a2ui",
  `{"version":"1.0","createSurface":{"surfaceId":"week","components":[{"id":"root","component":"Column","children":["input"]}]}}`,
  `{"version":"1.0","updateComponents":{"surfaceId":"week","components":[{"id":"input","component":"TextField","label":"Password"}]}}`,
  "```",
].join("\n");

function Reply({
  content,
  enabled = true,
}: {
  content: string;
  enabled?: boolean;
}) {
  return (
    <A2UIChatBoundary
      enabled={enabled}
      messages={enabled ? [{ id: MESSAGE_ID, content }] : []}
    >
      <ChatMessageText a2ui={enabled} content={content} messageId={MESSAGE_ID} />
    </A2UIChatBoundary>
  );
}

describe("a chat reply with A2UI", () => {
  it("keeps the exact text when the flag is off", () => {
    const { container } = render(<Reply content={VALID} enabled={false} />);

    expect(container.textContent).toBe(VALID);
    expect(screen.queryByText("Week preview")).toBeNull();
  });

  it("parses and validates the operations, and draws the surface without the code block", async () => {
    const { container } = render(<Reply content={VALID} />);

    expect(await screen.findByText("Week preview")).toBeInTheDocument();
    expect(container.textContent).not.toContain("createSurface");
    expect(container.textContent).not.toContain("updateComponents");
  });

  it("draws the code block for an omitted name, and never the control", async () => {
    const { container } = render(<Reply content={OMITTED} />);

    expect(
      await screen.findByText("Generated surface could not be drawn"),
    ).toBeInTheDocument();
    expect(container.textContent).toContain('"component":"TextField"');
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });
});
