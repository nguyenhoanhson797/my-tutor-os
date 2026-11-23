import "./setup";
import { describe, expect, it } from "vitest";
import { roundTripMarkdown, sanitizeMarkdown } from "@/features/studio/editors/richText";

describe("rich text markdown round-trip", () => {
  it("keeps lists, links, code and math", () => {
    const markdown = [
      "## Request flow",
      "",
      "- First step",
      "- Second step",
      "",
      "Read the [MDN docs](https://developer.mozilla.org).",
      "",
      "```js",
      "const x = 1;",
      "```",
      "",
      "Inline math $x^2$ stays text.",
    ].join("\n");
    const output = roundTripMarkdown(markdown);
    expect(output).toContain("Request flow");
    expect(output).toContain("First step");
    expect(output).toContain("Second step");
    expect(output).toContain("MDN docs");
    expect(output).toContain("https://developer.mozilla.org");
    expect(output).toContain("const x = 1;");
    expect(output).toContain("$x^2$");
  });

  it("drops raw HTML and script protocols", () => {
    const output = roundTripMarkdown(
      'Hello <script>alert("x")</script> <img src=x onerror=alert(1)> [bad](javascript:alert(1))',
    );
    expect(output).not.toContain("<script");
    expect(output).not.toContain("<img");
    expect(output).not.toContain("javascript:");
  });

  it("sanitises HTML without an editor", () => {
    expect(sanitizeMarkdown('<b>bold</b> <a href="javascript:x">bad</a>')).not.toContain(
      "<b>",
    );
    expect(sanitizeMarkdown('<b>bold</b> <a href="javascript:x">bad</a>')).not.toContain(
      "javascript:",
    );
  });
});
