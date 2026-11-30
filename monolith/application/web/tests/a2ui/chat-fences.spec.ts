import { describe, expect, it } from "vitest";

import {
  chatFenceMessageId,
  collectChatFences,
  hasChatFence,
  splitChatFences,
  type ChatFenceSegment,
  type ChatSegment,
} from "@/shared/a2ui/chat/fences";

/**
 * The fence splitter decides what the chat hands to the renderer and what it
 * draws as a code block. These tests pin the two acceptance states: operations
 * that parse and name catalog components are renderable, and a fence that is
 * not is refused rather than drawn.
 */

const KNOWN = new Set([
  "Column",
  "Row",
  "Card",
  "Title",
  "Text",
  "Caption",
  "Button",
  "Popover",
  "PopoverTrigger",
  "PopoverContent",
  "Modal",
]);
const isKnown = (name: string) => KNOWN.has(name);

const CREATE = `{"version":"1.0","createSurface":{"surfaceId":"s1","components":[{"id":"root","component":"Column","children":["title"]}]}}`;
const TITLE = `{"version":"1.0","updateComponents":{"surfaceId":"s1","components":[{"id":"title","component":"Title","text":"Week preview"}]}}`;

function fence(lines: string[], info = "a2ui"): string {
  return [`\`\`\`${info}`, ...lines, "```"].join("\n");
}

function onlyFence(segments: ChatSegment[]): ChatFenceSegment {
  const fences = segments.filter((segment): segment is ChatFenceSegment => segment.kind === "a2ui");
  expect(fences).toHaveLength(1);
  return fences[0];
}

describe("splitChatFences", () => {
  it("keeps prose and splits one complete fence with its raw block", () => {
    const block = fence([CREATE, TITLE]);
    const segments = splitChatFences(`Here is your week.\n\n${block}\n\nAnything else.`, isKnown);

    expect(segments.map(segment => segment.kind)).toEqual(["text", "a2ui", "text"]);
    expect(segments[0]).toEqual({ kind: "text", text: "Here is your week.\n\n" });
    expect(onlyFence(segments)).toMatchObject({
      index: 0,
      raw: block,
      renderable: true,
      names: ["Column", "Title"],
    });
    expect(segments[2]).toEqual({ kind: "text", text: "\n\nAnything else." });
  });

  it("numbers fences in the message so each gets its own render id", () => {
    const content = [fence([CREATE]), fence([TITLE])].join("\n");
    const segments = splitChatFences(content, isKnown);
    const ids = collectChatFences([{ id: "message", content }], isKnown).map(item => item.id);

    expect(ids).toEqual([
      chatFenceMessageId("message", 0),
      chatFenceMessageId("message", 1),
    ]);
    expect(chatFenceMessageId("message", 0)).not.toBe(chatFenceMessageId("message", 1));
  });

  it("refuses a name the catalog omits, so the chat draws its code block", () => {
    const block = fence([
      CREATE,
      `{"version":"1.0","updateComponents":{"surfaceId":"s1","components":[{"id":"input","component":"TextField","label":"Password"}]}}`,
    ]);
    const segment = onlyFence(splitChatFences(block, isKnown));

    expect(segment.renderable).toBe(false);
    expect(segment.refusal).toBe("unknown-component");
    expect(segment.names).toEqual(["Column", "TextField"]);
    expect(collectChatFences([{ id: "m", content: block }], isKnown)).toEqual([]);
  });

  it("refuses a malformed line instead of handing it to the renderer", () => {
    const segment = onlyFence(splitChatFences(fence([CREATE, "{not json", TITLE]), isKnown));
    expect(segment.renderable).toBe(false);
    expect(segment.refusal).toBe("malformed");
  });

  it("refuses a fence for a named target, which this chat does not mount", () => {
    const segment = onlyFence(splitChatFences(fence([CREATE], "a2ui target=recommendations"), isKnown));
    expect(segment.renderable).toBe(false);
    expect(segment.refusal).toBe("target");
  });

  it("refuses a surface for another catalog", () => {
    const block = fence([
      `{"version":"1.0","createSurface":{"surfaceId":"s1","catalogId":"someone/else@1","components":[{"id":"root","component":"Column"}]}}`,
    ]);
    const segment = onlyFence(splitChatFences(block, isKnown));
    expect(segment.renderable).toBe(false);
    expect(segment.refusal).toBe("foreign-catalog");
  });

  it("keeps a still-open fence as text while the reply streams", () => {
    const content = ["Before", "", "```a2ui", CREATE].join("\n");
    const segments = splitChatFences(content, isKnown);

    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ kind: "text", text: content });
  });

  it("keeps an a2ui marker inside another fenced block as prose", () => {
    const content = ["```ts", "```a2ui", "not json", "```"].join("\n");
    const segments = splitChatFences(content, isKnown);

    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ kind: "text", text: content });
  });

  it("checks names inside inline child objects too", () => {
    const block = fence([
      `{"version":"1.0","createSurface":{"surfaceId":"s1","components":[{"id":"root","component":"Column","children":[{"id":"inner","component":"TextField"}]}]}}`,
    ]);
    const segment = onlyFence(splitChatFences(block, isKnown));
    expect(segment.renderable).toBe(false);
    expect(segment.refusal).toBe("unknown-component");
  });
});

/**
 * The boundary only downloads the renderer when a reply could carry a fence;
 * these are the cases that must not pay for it (prose, an indented block, a
 * longer info string) and the two marker styles that must.
 */
describe("hasChatFence", () => {
  it("is false for prose, including an example of the marker in a sentence", () => {
    expect(hasChatFence("Here is your week. Nothing to draw.")).toBe(false);
    expect(hasChatFence("Write ```a2ui on its own line to draw a surface.")).toBe(false);
  });

  it("is false for another language and for an indented block", () => {
    expect(hasChatFence(["```ts", "const a = 1;", "```"].join("\n"))).toBe(false);
    expect(hasChatFence(["  ```a2ui", CREATE, "  ```"].join("\n"))).toBe(false);
  });

  it("is true for a backtick or tilde fence whose info token is exactly a2ui", () => {
    expect(hasChatFence(["```a2ui", CREATE, "```"].join("\n"))).toBe(true);
    expect(hasChatFence(["~~~~a2ui", CREATE, "~~~~"].join("\n"))).toBe(true);
    expect(hasChatFence("```a2ui target=week\n")).toBe(true);
  });
});
