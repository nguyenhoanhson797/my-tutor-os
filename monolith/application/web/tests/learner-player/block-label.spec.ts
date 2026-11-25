import { describe, expect, it } from "vitest";

import { blockLabel, blockTitle, type BlockLike } from "@/shared/blocks/blockLabel";

const typeLabel = (type: string) => `type:${type}`;

function block(type: string, data: Record<string, unknown>): BlockLike {
  return { type, data };
}

describe("blockTitle", () => {
  it("keeps a short heading whole, with no ellipsis", () => {
    expect(blockTitle(block("heading", { text: "The proof" }))).toBe("The proof");
  });

  it("shows the first six words and an ellipsis when there are more", () => {
    expect(
      blockTitle(block("heading", { text: "Why the sum of two odd numbers is always even" })),
    ).toBe("Why the sum of two odd…");
  });

  it("returns exactly six words without an ellipsis", () => {
    expect(blockTitle(block("rich_text", { markdown: "One two three four five six" }))).toBe(
      "One two three four five six",
    );
  });

  it("strips markdown marks and collapses whitespace before counting words", () => {
    expect(
      blockTitle(
        block("rich_text", {
          markdown: "**Photosynthesis**   turns [light](https://example.com) into sugar and oxygen",
        }),
      ),
    ).toBe("Photosynthesis turns light into sugar and…");
  });

  it("reads a quiz question from its prompt", () => {
    expect(
      blockTitle(block("quiz.single_choice", { prompt: "Which planet is closest to Earth?" })),
    ).toBe("Which planet is closest to Earth?");
  });

  it("reads a callout title before its body", () => {
    expect(
      blockTitle(block("callout", { title: "Key idea", markdown: "Something else entirely" })),
    ).toBe("Key idea");
  });

  it("reads the first flashcard's front", () => {
    expect(
      blockTitle(block("flashcards", { cards: [{ front: "Mitochondria", back: "Power" }] })),
    ).toBe("Mitochondria");
  });

  it("caps unspaced text, where six words can be a whole paragraph", () => {
    const title = blockTitle(block("rich_text", { markdown: "字".repeat(120) }));
    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(73);
  });

  it("is empty for a divider or a block with only blank text", () => {
    expect(blockTitle(block("divider", {}))).toBe("");
    expect(blockTitle(block("heading", { text: "   " }))).toBe("");
    expect(blockTitle(block("heading", { text: 42 }))).toBe("");
  });
});

describe("blockLabel", () => {
  it("uses the title when the block has text", () => {
    expect(blockLabel(block("heading", { text: "The proof" }), typeLabel)).toBe("The proof");
  });

  it("falls back to the type name when the block has no text of its own", () => {
    expect(blockLabel(block("divider", {}), typeLabel)).toBe("type:divider");
  });
});
