import { describe, expect, it } from "vitest";

import type { LearnerBlock } from "@/shared/contracts/platform";

import {
  activeGroupKey,
  blockLabel,
  buildLessonMap,
} from "@/features/player/lessonMapModel";

const typeLabel = (type: string) =>
  ({
    heading: "Heading",
    rich_text: "Text",
    callout: "Callout",
    divider: "Divider",
    quote: "Quote",
    image: "Image",
    file_embed: "File",
    video: "Video",
    code: "Code",
    diagram: "Diagram",
    "quiz.single_choice": "Single choice question",
    "quiz.multiple_choice": "Multiple choice question",
    "quiz.true_false": "True or false question",
    "quiz.fill_blank": "Fill in the blank question",
    flashcards: "Flashcards",
    reflection: "Reflection",
  })[type] ?? "Content";

const block = (id: string, value: Record<string, unknown>) =>
  ({ id, schemaVersion: 1, ...value }) as unknown as LearnerBlock;

const startLabel = "Lesson start";

describe("lesson map groups", () => {
  it("groups blocks under the nearest heading and names the group with its text", () => {
    const blocks = [
      block("h1", { type: "heading", data: { text: "Probe heading", level: 2 } }),
      block("r1", { type: "rich_text", data: { markdown: "First point." } }),
      block("c1", { type: "callout", data: { title: "Kick-off", markdown: "Text.", variant: "info" } }),
      block("h2", { type: "heading", data: { text: "What you gain", level: 2 } }),
      block("r2", { type: "rich_text", data: { markdown: "Second point." } }),
    ];

    const groups = buildLessonMap({ blocks, typeLabel, startLabel });

    expect(groups.map(group => group.title)).toEqual(["Probe heading", "What you gain"]);
    expect(groups[0].rows.map(row => row.label)).toEqual(["First point.", "Kick-off"]);
    expect(groups[1].rows.map(row => row.blockId)).toEqual(["r2"]);
    // The heading is the group title, not repeated as a row.
    expect(groups.flatMap(group => group.rows).map(row => row.blockId)).not.toContain("h1");
  });

  it("puts blocks before the first heading in a Lesson start group", () => {
    const blocks = [
      block("r1", { type: "rich_text", data: { markdown: "Before any heading." } }),
      block("h1", { type: "heading", data: { text: "Then a heading", level: 2 } }),
      block("r2", { type: "rich_text", data: { markdown: "After." } }),
    ];

    const groups = buildLessonMap({ blocks, typeLabel, startLabel });

    expect(groups.map(group => group.id)).toEqual([null, "h1"]);
    expect(groups[0].title).toBe("Lesson start");
    expect(groups[0].rows.map(row => row.label)).toEqual(["Before any heading."]);
  });

  it("does not invent an empty Lesson start group when the lesson opens with a heading", () => {
    const groups = buildLessonMap({
      blocks: [block("h1", { type: "heading", data: { text: "Opening", level: 2 } })],
      typeLabel,
      startLabel,
    });

    expect(groups.map(group => group.id)).toEqual(["h1"]);
  });

  it("keeps text that looks like filler instead of filtering the block out", () => {
    const groups = buildLessonMap({
      blocks: [
        block("r1", {
          type: "rich_text",
          data: { markdown: "Probe 12: lorem ipsum placeholder copy from the draft." },
        }),
      ],
      typeLabel,
      startLabel,
    });

    expect(groups[0].rows[0].label).toBe("Probe 12: lorem ipsum placeholder copy…");
    expect(groups[0].rows[0].typeOnly).toBe(false);
  });
});

describe("lesson map labels", () => {
  const cases: Array<[string, LearnerBlock, string]> = [
    [
      "callout title",
      block("b", { type: "callout", data: { title: "Kick-off", markdown: "Body.", variant: "info" } }),
      "Kick-off",
    ],
    [
      "callout first words without a title",
      block("b", {
        type: "callout",
        data: { markdown: "Watch the boundary between server and client code.", variant: "warning" },
      }),
      "Watch the boundary between server and…",
    ],
    [
      "quote",
      block("b", { type: "quote", data: { markdown: "Next.js removes the wiring, not the understanding." } }),
      "Next.js removes the wiring, not the…",
    ],
    [
      "reflection prompt",
      block("b", { type: "reflection", data: { prompt: "Which folder surprised you most?" } }),
      "Which folder surprised you most?",
    ],
    [
      "rich text",
      block("b", { type: "rich_text", data: { markdown: "Two angles add to 90 degrees." } }),
      "Two angles add to 90 degrees.",
    ],
    [
      "quiz prompt",
      block("b", {
        type: "quiz.single_choice",
        data: { prompt: "Where does app/page.tsx route to?", options: [] },
      }),
      "Where does app/page.tsx route to?",
    ],
    [
      "code first line",
      block("b", {
        type: "code",
        data: { code: 'import Link from "next/link";\nexport function Nav() {}', language: "tsx" },
      }),
      'import Link from "next/link";',
    ],
    [
      "image alt",
      block("b", { type: "image", data: { asset_id: null, alt: "Project folder structure" } }),
      "Project folder structure",
    ],
    [
      "image caption when the alt is empty",
      block("b", {
        type: "image",
        data: { asset_id: null, alt: "", caption: "app/ holds the routes." },
      }),
      "app/ holds the routes.",
    ],
    [
      "file title",
      block("b", { type: "file_embed", data: { asset_id: null, title: "Starter checklist.pdf" } }),
      "Starter checklist.pdf",
    ],
    [
      "video title",
      block("b", { type: "video", data: { title: "Why file-based routing clicks" } }),
      "Why file-based routing clicks",
    ],
    [
      "diagram alt",
      block("b", { type: "diagram", data: { source: "graph TD; Browser-->Server", format: "mermaid", alt: "Request flow" } }),
      "Request flow",
    ],
    [
      "diagram first line without an alt",
      block("b", { type: "diagram", data: { source: "graph TD; Browser-->Server", format: "mermaid", alt: "" } }),
      "graph TD; Browser--Server",
    ],
  ];

  it.each(cases)("labels a %s row with the block's own words", (_name, value, expected) => {
    expect(blockLabel(value, typeLabel)).toEqual({ label: expected, typeOnly: false });
  });

  it("uses the divider's type label, because a divider has no words", () => {
    expect(blockLabel(block("b", { type: "divider", data: {} }), typeLabel)).toEqual({
      label: "Divider",
      typeOnly: true,
    });
  });

  it("falls back to the type label only when the block is empty", () => {
    expect(blockLabel(block("b", { type: "rich_text", data: { markdown: "   " } }), typeLabel)).toEqual({
      label: "Text",
      typeOnly: true,
    });
    expect(
      blockLabel(block("b", { type: "image", data: { asset_id: null, alt: "", caption: "" } }), typeLabel),
    ).toEqual({ label: "Image", typeOnly: true });
  });
});

describe("lesson map helpers", () => {
  it("cuts long text at a word boundary with an ellipsis", () => {
    const long =
      "This sentence keeps going well past the label budget so it has to be cut short somewhere sensible.";
    const label = blockLabel(
      block("b", { type: "rich_text", data: { markdown: long } }),
      typeLabel,
    );

    expect(label.label).toBe("This sentence keeps going well past…");
    expect(label.typeOnly).toBe(false);
  });

  it("finds the open group from a row or the heading that introduces it", () => {
    const groups = buildLessonMap({
      blocks: [
        block("r1", { type: "rich_text", data: { markdown: "Before." } }),
        block("h1", { type: "heading", data: { text: "Section", level: 2 } }),
        block("r2", { type: "rich_text", data: { markdown: "After." } }),
      ],
      typeLabel,
      startLabel,
    });

    expect(activeGroupKey(groups, "r1")).toBe("start");
    expect(activeGroupKey(groups, "h1")).toBe("h1");
    expect(activeGroupKey(groups, "r2")).toBe("h1");
    expect(activeGroupKey(groups, "missing")).toBeUndefined();
  });
});
