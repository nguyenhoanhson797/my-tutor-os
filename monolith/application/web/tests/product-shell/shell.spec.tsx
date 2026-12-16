import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { getSession, invalidateSession, platformFetch } from "@/shared/api/platform";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/shared/contracts/platform";
import { uiContext } from "@/tests/ui-context/fixtures";

const fixture = vi.hoisted(() => {
  const replace = vi.fn();
  const push = vi.fn();
  const back = vi.fn();
  return { pathname: "/learn/today", replace, router: { replace, push, back } };
});
vi.mock("next/navigation", () => ({
  usePathname: () => fixture.pathname,
  useRouter: () => fixture.router,
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a
      href={href}
      onClick={event => {
        event.preventDefault();
        fixture.router.push(href);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({ theme: "snow", setTheme: vi.fn(), language: "en", setLanguage: vi.fn() }),
}));

const signed: SessionView = {
  user: { id: "user-1", email: "learner@example.test", display_name: "Alex Carter", email_verified: true },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
};
const anonymous = { csrf_token: "csrf", user: null, tenant: null, memberships: [], permissions: [] };

let session: SessionView;
let context: ReturnType<typeof uiContext> | null;
let calls: { url: string; init?: RequestInit }[];
let respond: (url: string, init?: RequestInit) => Response | Promise<Response>;

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

function renderShell() {
  return render(
    <ProductAppShell>
      <p>Page content</p>
    </ProductAppShell>,
  );
}

function SettingsPageProbe({ requests, failures }: { requests: Promise<void>[]; failures: unknown[] }) {
  useEffect(() => {
    requests.push(
      platformFetch("/settings/profile")
        .then(() => undefined)
        .catch(cause => {
          failures.push(cause);
        }),
    );
  }, [failures, requests]);

  return <h1>Settings UI</h1>;
}

describe("ProductAppShell", () => {
  beforeEach(() => {
    fixture.pathname = "/learn/today";
    fixture.replace.mockClear();
    fixture.router.push.mockClear();
    fixture.router.back.mockClear();
    invalidateSession();
    invalidateUiContext();
    session = signed;
    context = uiContext();
    calls = [];
    respond = url => {
      if (url.endsWith("/ui/bootstrap")) return json({ session, context });
      if (url.endsWith("/auth/session")) return json(session);
      if (url.includes("/ui/context")) return json(context);
      return json({});
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return respond(url, init);
      }),
    );
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      media: "",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });
  afterEach(async () => {
    // Antd's menu schedules a state update after the test body. Let it run inside act, then unmount.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the page inside the shell for a signed-in learner", async () => {
    renderShell();
    expect(await screen.findByText("Page content")).toBeInTheDocument();
    expect(screen.getAllByRole("navigation", { name: "Section navigation" }).length).toBeGreaterThan(0);
  });

  it("paints the shell frame before the session answers", () => {
    // The desktop window must show the frame it is about to use, not a
    // centred spinner. The request stays unresolved for this assertion.
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    render(
      <ProductAppShell>
        <p>Page content</p>
      </ProductAppShell>,
    );
    expect(screen.getByText("Loading your workspace…")).toBeInTheDocument();
    expect(document.querySelector("header")).not.toBeNull();
    expect(document.querySelector("main#platform-main")).not.toBeNull();
    expect(screen.queryByText("Checking your session…")).toBeNull();
  });

  it("sends no data read before the session resolves on a fresh install", async () => {
    // 0.0.9 clean-machine walk: the very first data response on a fresh install
    // was a 401. The desktop's local owner is created by the session read
    // itself and the mt_session cookie rides on that response, so any request
    // sent before it answers is anonymous and refused — the shell must hold its
    // data reads until the gate answers, and that one bootstrap read carries
    // the context the rail paints from: no serial second read at all.
    session = { ...signed, user: { ...signed.user!, local_owner: true } };
    let releaseBootstrap: (() => void) | null = null;
    let contextReads = 0;
    respond = url => {
      if (url.endsWith("/ui/bootstrap")) {
        return new Promise<Response>(resolve => {
          releaseBootstrap = () => resolve(json({ session, context }));
        });
      }
      if (url.includes("/ui/context")) {
        contextReads += 1;
        return json(context);
      }
      return json({});
    };
    renderShell();
    // The handshake is still in flight: the skeleton is painted and nothing but
    // the bootstrap read has left the page.
    expect(screen.getByText("Loading your workspace…")).toBeInTheDocument();
    expect(calls.map(call => call.url)).toEqual(["/api/v1/ui/bootstrap"]);
    expect(contextReads).toBe(0);
    // Bootstrap answers session and context together, and the shell paints:
    // the standalone context read never fires.
    await act(async () => {
      releaseBootstrap?.();
    });
    expect(await screen.findByText("Page content")).toBeInTheDocument();
    expect(contextReads).toBe(0);
    expect(calls.filter(call => call.url.includes("/ui/bootstrap"))).toHaveLength(1);
    expect(calls.some(call => call.url.includes("/auth/session"))).toBe(false);
  });

  it("keeps the gate and offers retry when the API is down, never bouncing to sign-in", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    // The initial ladder is short and strictly bounded: a few progressively spaced
    // bootstrap attempts, then the connection card with Retry in under two seconds
    // instead of a 35-second serial budget. No session or ui/context read is
    // attempted for a failed gate.
    vi.useFakeTimers();
    try {
      render(
        <ProductAppShell>
          <p>Page content</p>
        </ProductAppShell>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(screen.queryByText("Unable to connect")).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(screen.getByText("Unable to connect")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry connection" })).toBeInTheDocument();
      expect(fixture.replace).not.toHaveBeenCalled();
      const urls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(urls.filter(url => url.includes("/ui/bootstrap"))).toHaveLength(4);
      expect(urls.some(url => url.includes("/auth/session"))).toBe(false);
      expect(urls.some(url => url.includes("/ui/context"))).toBe(false);
      // The quiet background retry is still a single delayed read, not a tight loop.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9_000);
      });
      expect(fetchMock.mock.calls).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lands on the connection card when the bootstrap read hangs, never bouncing to sign-in", async () => {
    // A local API that accepts the connection but never answers would leave the
    // first bootstrap read pending forever: no retry fires and no card appears.
    // The hung-read budget aborts it, the provider spends its short bounded retry
    // budget, and when the API still never answers the person gets the connection
    // card with the real reason. AbortSignal.timeout is driven by the event loop's
    // real clock, so the spec drives the abort itself through the same faked timers
    // the retry delays use.
    vi.stubGlobal("AbortSignal", {
      timeout: (ms: number) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout.", "TimeoutError")), ms);
        return controller.signal;
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("/ui/bootstrap")) {
          // Never settles on its own; only the abort can end the read, the way
          // a real fetch ends when its signal times out.
          const signal = init?.signal;
          return new Promise<Response>((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason));
          });
        }
        return respond(String(input), init);
      }),
    );
    vi.useFakeTimers();
    try {
      render(
        <ProductAppShell>
          <p>Page content</p>
        </ProductAppShell>,
      );
      // Four bounded attempts: each hung read aborts at 20 s, with the 400 ms and 1.2 s
      // retry delays between them (81.6 s total), then the card appears.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(82_000);
      });
      expect(screen.getByText("Unable to connect")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry connection" })).toBeInTheDocument();
      expect(fixture.replace).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders a legal page without waiting for the session", () => {
    fixture.pathname = "/privacy";
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    render(
      <ProductAppShell>
        <h1>Privacy policy</h1>
      </ProductAppShell>,
    );
    expect(screen.getByText("Privacy policy")).toBeInTheDocument();
    expect(screen.queryByText("Loading your workspace…")).toBeNull();
  });

  it("opens the notification list from the Account menu and links to all notifications", async () => {
    respond = url => {
      if (url.endsWith("/ui/bootstrap")) return json({ session, context });
      if (url.endsWith("/auth/session")) return json(session);
      if (url.includes("/ui/context")) return json(context);
      if (url.includes("/notifications/unread-count")) return json({ count: 1 });
      if (url.includes("/notifications?")) {
        return json({
          items: [
            {
              id: "n1",
              kind: "invite",
              title: "Course invitation",
              body: "",
              ref: null,
              created_at: "2026-04-29T10:00:00Z",
              read: false,
            },
          ],
          next_cursor: null,
        });
      }
      return json({});
    };
    renderShell();

    // The unread count rides on the Account trigger, so the menu is reachable by that name.
    fireEvent.click(await screen.findByRole("button", { name: /^Account/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Notifications/ }));
    expect(await screen.findByRole("link", { name: "View all notifications" })).toHaveAttribute(
      "href",
      "/notifications",
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() =>
      expect(calls.some(call => call.url.endsWith("/notifications/read"))).toBe(true),
    );
  });

  it("sends a signed-out visitor on a protected page to sign in and back to that page", async () => {
    respond = url => {
      if (url.endsWith("/ui/bootstrap")) return json({ session: anonymous, context: null });
      if (url.endsWith("/auth/session")) return json(anonymous);
      if (url.includes("/ui/context")) return new Response("{}", { status: 401 });
      return json({});
    };
    renderShell();
    await waitFor(() => expect(fixture.replace).toHaveBeenCalledWith("/signin?next=%2Flearn%2Ftoday"));
    expect(screen.queryByText("Page content")).not.toBeInTheDocument();
    // One bootstrap answer, no legacy session read, and a signed-out session
    // never triggers a ui/context read.
    expect(calls.filter(call => call.url.includes("/ui/bootstrap"))).toHaveLength(1);
    expect(calls.some(call => call.url.includes("/auth/session"))).toBe(false);
    expect(calls.some(call => call.url.includes("/ui/context"))).toBe(false);
  });

  it("keeps the shell and the session when a child request answers 401", async () => {
    // 0.0.8: Account → Settings landed on /signin?next=%2Fsettings because one
    // refused settings read cleared the session. A child endpoint's 401 is that
    // endpoint's answer; only the session endpoint may end the session.
    renderShell();
    expect(await screen.findByText("Page content")).toBeInTheDocument();
    respond = url => {
      if (url.endsWith("/auth/session")) return json(session);
      return new Response(
        JSON.stringify({ code: "settings_unavailable", message: "", details: {}, request_id: "req-1" }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    };
    await act(async () => {
      await expect(platformFetch("/settings/profile")).rejects.toMatchObject({ status: 401 });
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(fixture.replace).not.toHaveBeenCalled();
    expect(screen.getByText("Page content")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Account/ })).toBeInTheDocument();
  });

  it("reopens Settings after navigating back without redirecting on a child 401", async () => {
    let settingsReads = 0;
    respond = url => {
      if (url.endsWith("/ui/bootstrap")) return json({ session, context });
      if (url.endsWith("/auth/session")) return json(session);
      if (url.includes("/ui/context")) return json(context);
      if (url.endsWith("/settings/profile")) {
        settingsReads += 1;
        return json(
          settingsReads === 2
            ? { code: "settings_unavailable", message: "" }
            : { display_name: "Alex Carter" },
          settingsReads === 2 ? 401 : 200,
        );
      }
      return json({});
    };

    const settingsRequests: Promise<void>[] = [];
    const settingsFailures: unknown[] = [];
    const route = () => (
      <ProductAppShell>
        {fixture.pathname === "/settings" ? (
          <SettingsPageProbe requests={settingsRequests} failures={settingsFailures} />
        ) : (
          <p>Home page</p>
        )}
      </ProductAppShell>
    );
    const view = render(route());
    expect(await screen.findByText("Home page")).toBeInTheDocument();

    async function openSettings(readCount: number) {
      fireEvent.click(await screen.findByRole("button", { name: /^Account/ }));
      const settingsLink = await screen.findByRole("link", { name: "Settings" });
      expect(settingsLink).toHaveAttribute("href", "/settings");
      fireEvent.click(settingsLink);
      expect(fixture.router.push).toHaveBeenCalledWith("/settings");
      fixture.pathname = "/settings";
      view.rerender(route());
      expect(await screen.findByRole("heading", { name: "Settings UI" })).toBeInTheDocument();
      await waitFor(() => expect(settingsRequests).toHaveLength(readCount));
      await act(async () => {
        await settingsRequests[readCount - 1];
      });
    }

    await openSettings(1);
    expect(settingsFailures).toHaveLength(0);

    fixture.router.back();
    fixture.pathname = "/learn/today";
    view.rerender(route());
    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(fixture.router.back).toHaveBeenCalledOnce();

    await openSettings(2);
    expect(settingsFailures[0]).toMatchObject({ status: 401 });
    expect(getSession()?.user?.id).toBe("user-1");
    expect(screen.getByRole("heading", { name: "Settings UI" })).toBeInTheDocument();
    expect(fixture.replace).not.toHaveBeenCalledWith("/signin?next=%2Fsettings");
  });

  it("navigates to search with the encoded query and ignores an empty query", async () => {
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    const input = await screen.findByRole("searchbox", { name: "Search the marketplace" });
    const form = input.closest("form")!;
    fireEvent.change(input, { target: { value: "  linear algebra  " } });
    fireEvent.submit(form);

    await waitFor(() =>
      expect(fixture.router.push).toHaveBeenCalledWith("/search?q=linear%20algebra"),
    );
    expect(calls.some(call => call.url.includes("/search?q="))).toBe(false);

    fixture.router.push.mockClear();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(form);
    expect(fixture.router.push).not.toHaveBeenCalled();
  });

  it("signs out from the Account menu and returns to sign-in", async () => {
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: /^Account/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(fixture.replace).toHaveBeenCalledWith("/signin"));
    const logout = calls.find(call => call.url.endsWith("/auth/logout"));
    expect(logout?.init?.method).toBe("POST");
  });

  describe("role-based entries — compiled by the server, never derived", () => {
    async function openMenu() {
      renderShell();
      fireEvent.click(await screen.findByRole("button", { name: /^Account/ }));
      // Let the antd menu finish its state updates inside act before the assertions run.
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 50));
      });
    }

    it("hides Admin and the Teaching group from a learner", async () => {
      session = { ...signed, user: { ...signed.user!, email_verified: false } };
      context = uiContext({ create: false, publish: false, role: "learner", emailVerified: false });
      await openMenu();
      await screen.findByRole("menuitem", { name: "Sign out" });
      expect(screen.queryByRole("menuitem", { name: "Admin" })).toBeNull();
      expect(screen.queryByText("Teaching")).toBeNull();
    });

    it("shows Admin and the Operate entry to a platform operator", async () => {
      session = { ...signed, permissions: ["catalog.moderate", "platform.operator"] };
      context = uiContext({ operate: true });
      await openMenu();
      expect(await screen.findByRole("menuitem", { name: "Admin" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Operate" })).toHaveAttribute("href", "/operator");
    });

    it("gives a compiled creator no Teaching group: authoring is an edit mode, not a menu", async () => {
      renderShell();
      // The icon rail and the touch section row both carry the compiled sections.
      expect((await screen.findAllByRole("link", { name: "My Courses" })).length).toBeGreaterThan(0);
      expect(screen.queryByText("Teaching")).toBeNull();
      expect(screen.queryByRole("link", { name: "Studio" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Path Builder" })).toBeNull();
    });
  });

  describe("the desktop's local owner — the built-in account that never signed in", () => {
    async function openMenu() {
      renderShell();
      fireEvent.click(await screen.findByRole("button", { name: /^Account/ }));
      // Let the antd menu finish its state updates inside act before the assertions run.
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 50));
      });
    }

    it("shows no Sign out, no Switch workspace and no Sharing to a local owner", async () => {
      session = { ...signed, user: { ...signed.user!, local_owner: true } };
      await openMenu();
      await screen.findByRole("menuitem", { name: /^Notifications/ });
      expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Switch workspace" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Sharing & course packages" })).toBeNull();
      expect(screen.queryByText("Workspace")).toBeNull();
    });

    it("keeps Notifications, Settings and Account and data for a local owner", async () => {
      session = { ...signed, user: { ...signed.user!, local_owner: true } };
      await openMenu();
      expect(screen.getByRole("menuitem", { name: /^Notifications/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Account and data" })).toBeInTheDocument();
    });

    it("keeps Language and compiled operator entries for a local owner", async () => {
      session = { ...signed, user: { ...signed.user!, local_owner: true } };
      context = uiContext({ operate: true });
      await openMenu();
      expect(screen.getByRole("menuitem", { name: /^Language/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Operate" })).toHaveAttribute("href", "/operator");
      expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/platform-admin");
    });

    it("keeps today's full menu for a real account", async () => {
      await openMenu();
      expect(await screen.findByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Switch workspace" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Sharing & course packages" })).toBeInTheDocument();
    });
  });
});
