import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FunnelPageView } from "@/features/platform/funnel/FunnelPageView";
import { platformFetch } from "@/shared/api/platform";

// Item 5 phase 2: a route reports that a visit reached it with one `page_view` of the
// route path — the name and shape `mytutoros/platform/funnel` accepts — through the
// product client, which carries the session cookie and the CSRF header the endpoint
// checks. The view is reported on mount, once.

vi.mock("@/shared/api/platform", async importOriginal => {
  const actual = await importOriginal<typeof import("@/shared/api/platform")>();
  return { ...actual, platformFetch: vi.fn(async () => ({ accepted: 1 })) };
});

beforeEach(() => {
  window.sessionStorage.clear();
  vi.mocked(platformFetch).mockClear();
});

afterEach(() => cleanup());

describe("FunnelPageView", () => {
  it("sends one page_view of its screen with an opaque visit key", async () => {
    render(<FunnelPageView screen="/signup" />);

    await vi.waitFor(() => expect(platformFetch).toHaveBeenCalledTimes(1));
    const [path, options] = vi.mocked(platformFetch).mock.calls[0];
    expect(path).toBe("/funnel/events");
    expect(options).toMatchObject({ method: "POST" });
    const body = options?.body as {
      events: Array<{ event_type: string; screen: string; visit_id: string }>;
    };
    expect(body.events).toEqual([
      {
        event_type: "page_view",
        screen: "/signup",
        visit_id: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
      },
    ]);
  });

  it("keeps one visit key across reloads of the same tab", async () => {
    const first = render(<FunnelPageView screen="/signup" />);
    await vi.waitFor(() => expect(platformFetch).toHaveBeenCalledTimes(1));
    first.unmount();

    render(<FunnelPageView screen="/signin" />);
    await vi.waitFor(() => expect(platformFetch).toHaveBeenCalledTimes(2));

    const firstVisit = (vi.mocked(platformFetch).mock.calls[0][1]?.body as {
      events: Array<{ visit_id: string }>;
    }).events[0].visit_id;
    const secondVisit = (vi.mocked(platformFetch).mock.calls[1][1]?.body as {
      events: Array<{ visit_id: string }>;
    }).events[0].visit_id;
    expect(secondVisit).toBe(firstVisit);
  });

  it("renders nothing: the report never becomes visible chrome", () => {
    const { container } = render(<FunnelPageView screen="/signup" />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("swallows a failed report instead of failing the screen", async () => {
    vi.mocked(platformFetch).mockRejectedValueOnce(new Error("offline"));
    render(<FunnelPageView screen="/verify-email" />);
    await vi.waitFor(() => expect(platformFetch).toHaveBeenCalledTimes(1));
    // No unhandled rejection and no error UI: the screen is unaffected.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
