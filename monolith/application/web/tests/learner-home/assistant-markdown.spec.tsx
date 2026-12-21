import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AssistantMarkdown } from "@/shared/chat/AssistantMarkdown";
import { streamingMarkdown } from "@/shared/chat/streamingMarkdown";

/** The Suspense fallback is the plain words; waiting for it to leave means the lazy renderer mounted. */
async function markdownSettled(container: HTMLElement) {
  await waitFor(() => expect(container.querySelector(".whitespace-pre-line")).toBeNull());
}

describe("streamingMarkdown", () => {
  it("leaves complete Markdown alone", () => {
    const text = "**Bold** and `code`\n\n```ts\nconst x = 1\n```\n\n1. First\n2. Second";
    expect(streamingMarkdown(text)).toBe(text);
  });

  it("closes a half-typed bold marker instead of showing it raw", () => {
    expect(streamingMarkdown("Hello **wor")).toBe("Hello **wor**");
  });

  it("closes a half-typed code span", () => {
    expect(streamingMarkdown("Use `co")).toBe("Use `co`");
  });

  it("drops a marker with nothing after it yet", () => {
    expect(streamingMarkdown("Hello **")).toBe("Hello ");
  });

  it("leaves an unclosed fence open: Markdown closes it at end of input", () => {
    const text = "```ts\nconst partial = 1";
    expect(streamingMarkdown(text)).toBe(text);
  });

  it("does not treat list bullets or arithmetic as emphasis", () => {
    expect(streamingMarkdown("* item one")).toBe("* item one");
    expect(streamingMarkdown("2 * 3")).toBe("2 * 3");
  });

  it("does not touch intraword underscores", () => {
    expect(streamingMarkdown("the file_name column")).toBe("the file_name column");
  });

  it("only completes the last line", () => {
    // The finished paragraph above keeps its literal marker; the streaming line is closed.
    expect(streamingMarkdown("a ** b\nnext **wor")).toBe("a ** b\nnext **wor**");
  });

  it("closes a marker on its own line, before a following list", () => {
    // Appending at the end of the segment would put the closer after the list,
    // where Markdown prints it instead of closing the bold across the blank line.
    expect(streamingMarkdown("Intro **half\n\n1. one")).toBe("Intro **half**\n\n1. one");
  });
});

describe("AssistantMarkdown", () => {
  it("renders bold, inline code, a fenced block, both lists and a safe link", async () => {
    const text = [
      "**Bold** and `inline`.",
      "",
      "```ts",
      "const x = 1",
      "```",
      "",
      "1. First",
      "2. Second",
      "",
      "- One",
      "- Two",
      "",
      "[Docs](https://example.com/guide)",
    ].join("\n");
    const { container } = render(<AssistantMarkdown text={text} />);
    await markdownSettled(container);

    expect(container.querySelector("strong")?.textContent).toBe("Bold");
    expect(container.querySelector("p code")?.textContent).toBe("inline");
    expect(container.querySelector("pre code")?.textContent).toContain("const x = 1");
    expect([...container.querySelectorAll("ol > li")].map(li => li.textContent)).toEqual([
      "First",
      "Second",
    ]);
    expect([...container.querySelectorAll("ul > li")].map(li => li.textContent)).toEqual([
      "One",
      "Two",
    ]);
    expect(container.querySelector('a[href="https://example.com/guide"]')?.textContent).toBe(
      "Docs",
    );
  });

  it("skips raw HTML and refuses an unsafe link", async () => {
    const text = 'Safe <img src="x" onerror="alert(1)"> and [bad](javascript:alert(1))';
    const { container } = render(<AssistantMarkdown text={text} />);
    await markdownSettled(container);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("Safe");
    expect(container.textContent).toContain("bad");
  });

  it("streams a half-typed bold marker without a raw marker flash", async () => {
    const { container, rerender } = render(<AssistantMarkdown text="Hello **wor" streaming />);
    await markdownSettled(container);

    expect(container.querySelector("strong")?.textContent).toBe("wor");
    expect(container.textContent).not.toContain("**");

    // The closing marker lands: the same strong reads the same, nothing jumps.
    rerender(<AssistantMarkdown text="Hello **world**" />);
    await waitFor(() => expect(container.querySelector("strong")?.textContent).toBe("world"));
    expect(container.textContent).not.toContain("**");
  });

  it("streams a mid-list answer as a list, without a crash", async () => {
    const { container } = render(<AssistantMarkdown text={"1. First\n2. Sec"} streaming />);
    await markdownSettled(container);

    expect([...container.querySelectorAll("ol > li")].map(li => li.textContent)).toEqual([
      "First",
      "Sec",
    ]);
  });

  it("streams an unclosed fence as a code block, not raw backticks", async () => {
    const { container } = render(<AssistantMarkdown text={"```ts\nconst partial = 1"} streaming />);
    await markdownSettled(container);

    expect(container.querySelector("pre code")?.textContent).toContain("const partial = 1");
    expect(container.textContent).not.toContain("```");
  });

  it("renders nothing for an empty answer", () => {
    const { container } = render(<AssistantMarkdown text="" />);
    expect(container.innerHTML).toBe("");
  });
});
