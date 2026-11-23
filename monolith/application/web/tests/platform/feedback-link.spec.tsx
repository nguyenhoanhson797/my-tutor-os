import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FeedbackLink } from "@/features/platform/feedback/FeedbackLink";

// The feedback channel is configuration, never code: an https form opens in its own tab, a mailto
// hands over to the mail client, and an unconfigured deployment shows nothing at all rather than a
// link that goes nowhere.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

beforeEach(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("FeedbackLink", () => {
  it("renders nothing when no channel is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "");
    const { container } = render(<FeedbackLink />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("opens a form URL in its own tab", () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "https://forms.example.com/feedback");
    render(<FeedbackLink />);
    const link = screen.getByRole("link", { name: "Send feedback" });
    expect(link).toHaveAttribute("href", "https://forms.example.com/feedback");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("hands a mailto address to the mail client in place", () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "mailto:team@example.com?subject=Feedback");
    render(<FeedbackLink />);
    const link = screen.getByRole("link", { name: "Send feedback" });
    expect(link).toHaveAttribute("href", "mailto:team@example.com?subject=Feedback");
    expect(link).not.toHaveAttribute("target");
  });

  it("ignores surrounding whitespace", () => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "  mailto:team@example.com  ");
    render(<FeedbackLink />);
    expect(screen.getByRole("link", { name: "Send feedback" })).toHaveAttribute(
      "href",
      "mailto:team@example.com",
    );
  });

  it.each([
    ["javascript:alert(1)"],
    ["http://forms.example.com/feedback"],
    ["data:text/html,<script>alert(1)</script>"],
    ["//forms.example.com/feedback"],
    ["forms.example.com/feedback"],
  ])("refuses to render an href it cannot trust: %s", value => {
    vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", value);
    const { container } = render(<FeedbackLink />);
    expect(container).toBeEmptyDOMElement();
  });
});
