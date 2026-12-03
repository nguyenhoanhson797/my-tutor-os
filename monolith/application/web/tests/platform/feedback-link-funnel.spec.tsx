import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FeedbackLink } from "@/features/platform/feedback/FeedbackLink";
import { platformFetch } from "@/shared/api/platform";

// Item 5 phase 2: the browser reports a click on the feedback link as one `page_view` of
// the screen it happened on — the name `mytutoros/platform/funnel` accepts — through the
// product client, which carries the session cookie and the CSRF header the endpoint
// checks. The link itself is configuration and must keep working regardless.

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn(async () => ({ accepted: 1 })) };
});

beforeEach(() => {
  vi.mocked(platformFetch).mockClear();
  vi.stubEnv("NEXT_PUBLIC_FEEDBACK_URL", "https://forms.example.com/feedback");
  window.history.replaceState({}, "", "/signin");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.history.replaceState({}, "", "/");
});

describe("the feedback link reports its funnel event", () => {
  it("sends one page_view of the current screen with the feedback link prop", async () => {
    render(<FeedbackLink />);
    fireEvent.click(screen.getByRole("link", { name: "Send feedback" }));

    await vi.waitFor(() => expect(platformFetch).toHaveBeenCalledTimes(1));
    const [path, options] = vi.mocked(platformFetch).mock.calls[0];
    expect(path).toBe("/funnel/events");
    expect(options).toMatchObject({ method: "POST" });
    const body = options?.body as {
      events: Array<{ event_type: string; screen: string; visit_id: string; props?: unknown }>;
    };
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      event_type: "page_view",
      screen: "/signin",
      props: { link: "feedback" },
    });
    // Opaque, url-safe, 8-64 characters: the backend refuses anything else.
    expect(body.events[0].visit_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it("keeps the link's own destination and target while it reports", () => {
    render(<FeedbackLink />);
    const link = screen.getByRole("link", { name: "Send feedback" });
    expect(link).toHaveAttribute("href", "https://forms.example.com/feedback");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
