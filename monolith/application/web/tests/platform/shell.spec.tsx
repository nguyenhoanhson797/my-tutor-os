import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { invalidateSession } from "@/shared/api/platform";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/shared/contracts/platform";
import { uiContext } from "@/tests/ui-context/fixtures";

const state = vi.hoisted(() => ({ pathname: "/learn/today", replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ replace: state.replace, push: state.push }),
}));
vi.mock("@/context/AppShellContext", () => ({ useAppShell: () => ({ theme: "snow", setTheme: vi.fn() }) }));

// Session response shape on GET /api/v1/auth/session.
const session = (email_verified: boolean): SessionView => ({
  user: { id: "user-1", email: "learner@example.test", display_name: "Learner", email_verified },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
});

let currentSession: SessionView = session(true);
let currentContext: ReturnType<typeof uiContext> | null = null;
let contextStatus = 200;
// One-shot statuses for the next /ui/context calls, consumed in order.
let contextStatuses: number[] = [];

beforeEach(() => {
  state.pathname = "/learn/today";
  state.replace.mockClear();
  currentSession = session(true);
  currentContext = uiContext();
  contextStatus = 200;
  contextStatuses = [];
  invalidateSession();
  invalidateUiContext();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/ui/bootstrap")) {
        // Bootstrap carries the context half or omits it (null) exactly when
        // the standalone read would fail, consuming one queued status.
        const status = contextStatuses.length ? contextStatuses.shift()! : contextStatus;
        const body = { session: currentSession, context: status === 200 ? currentContext : null };
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/ui/context")) {
        const status = contextStatuses.length ? contextStatuses.shift()! : contextStatus;
        if (status !== 200) return new Response("{}", { status });
        return new Response(JSON.stringify(currentContext), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/auth/session")) {
        return new Response(JSON.stringify(currentSession), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("{}", { status: 404 });
    }),
  );
});

async function renderShell() {
  render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
  await screen.findByText("Home");
}

function sectionNavs() {
  return screen.getAllByRole("navigation", { name: "Section navigation" });
}

/** The icon rail comes first in the shell; its links are labelled icons. */
function railHrefs() {
  return within(sectionNavs()[0]).getAllByRole("link").map(link => link.getAttribute("href"));
}

/** The touch row keeps the visible section labels. */
function sectionRows() {
  const navs = sectionNavs();
  return within(navs[navs.length - 1]).getAllByRole("link").map(link => [link.textContent, link.getAttribute("href")]);
}

describe("MyTutorOS product shell — one shell, three destinations", () => {
  it("hides the global top bar and Learn's chrome on the lesson player route", async () => {
    state.pathname = "/learn/courses/e1/lessons/l1";
    await renderShell();

    // The player draws its own compact bar; account and section nav are not on screen.
    expect(screen.queryByRole("button", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Section navigation" })).toBeNull();
    // The shell also drops the chrome height the page's viewport maths would subtract.
    expect(document.querySelector('[class*="--layout-chrome-height:0px"]')).not.toBeNull();
  });

  it("renders Learn, Marketplace and its sections for a verified creator at /learn/today", async () => {
    await renderShell();
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    // The rail carries the Learn sections plus Marketplace and the create entry.
    expect(railHrefs()).toEqual([
      "/learn/today",
      "/learn/courses",
      "/learn/paths",
      "/learn/progress",
      "/discover",
      "/learn/courses?new=1",
    ]);
    // The touch row mirrors the rail: Learn's sections then Marketplace. Authoring is an edit mode
    // inside My Courses and My Paths, not a menu.
    expect(sectionRows()).toEqual([
      ["My tutor", "/learn/today"],
      ["My Courses", "/learn/courses"],
      ["My Paths", "/learn/paths"],
      ["Progress", "/learn/progress"],
      ["Marketplace", "/discover"],
    ]);
    expect(screen.queryByText("Teaching")).toBeNull();
  });

  it("renders the same sections for a learner the server compiled without create", async () => {
    currentContext = uiContext({ create: false, publish: false, role: "learner" });
    currentSession = session(false);
    await renderShell();
    expect(screen.queryByText("Teaching")).toBeNull();
    expect(sectionRows().map(([label]) => label)).toEqual([
      "My tutor",
      "My Courses",
      "My Paths",
      "Progress",
      "Marketplace",
    ]);
    expect(railHrefs()).not.toContain("/learn/courses?new=1");
  });

  it("keeps the operator entry in the Account menu, only for an operator", async () => {
    currentContext = uiContext({ operate: true });
    state.pathname = "/operator";
    await renderShell();
    const account = screen.getByRole("button", { name: "Account" });
    expect(account).toHaveAttribute("aria-current", "page");
    expect(railHrefs()).toContain("/learn/today");
    expect(railHrefs()).toContain("/discover");
    fireEvent.click(account);
    expect(await screen.findByRole("link", { name: "Operate" })).toHaveAttribute("href", "/operator");
  });

  it("renders no Companion row, even when the agent is available", async () => {
    currentContext = uiContext({ agentAvailable: true });
    await renderShell();
    const hrefs = sectionNavs().flatMap(nav =>
      within(nav).getAllByRole("link").map(link => link.getAttribute("href")),
    );
    expect(hrefs).not.toContain("/companion");
  });
  it("re-reads the context once after sign-in instead of keeping the signed-out error", async () => {
    // Bootstrap omitted the context as a signed-out answer; signing in
    // navigates client-side, so the shell stays mounted and the standalone
    // context read must recover instead of keeping that first 401.
    contextStatuses = [401, 200];
    render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
    expect(await screen.findByText("Home", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText("The workspace could not be loaded")).toBeNull();
    expect(screen.queryByText("Your session has ended. Sign in again to continue.")).toBeNull();
  });

  it("heals a first paint that raced the local API instead of showing Unable to connect", async () => {
    // A cold desktop start can paint the shell before uvicorn binds its socket: the first bootstrap
    // read is a network failure. The provider retries on its own, so the card is never painted.
    const realFetch = globalThis.fetch;
    let failures = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("/ui/bootstrap") && failures > 0) {
          failures--;
          throw new TypeError("Failed to fetch");
        }
        return realFetch(input, init);
      }),
    );
    render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
    expect(await screen.findByText("Home", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText("Unable to connect")).toBeNull();
  });

  it("fails closed when the context cannot be read: error with retry, no nav", async () => {
    contextStatus = 503;
    render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
    await screen.findByRole("alert");
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    expect(screen.queryByText("Home")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry connection" })).toBeInTheDocument();
    const fetchMock = vi.mocked(globalThis.fetch);
    const paths = fetchMock.mock.calls.map(([input]) => String(input));
    // One bootstrap answer (its context half omitted on the 503), then the
    // standalone context read owns the failure exactly once: no retry ladder.
    expect(paths.filter(url => url.includes("/ui/bootstrap"))).toHaveLength(1);
    expect(paths.filter(url => url.includes("/ui/context"))).toHaveLength(1);
  });

  it("lands on the fail-closed card when the ui/context read hangs", async () => {
    // The read that paints the rail has the same hung-read budget as the
    // session: an API that accepts but never answers aborts at 20 seconds, and
    // the shell fails closed with its retry card instead of holding a skeleton
    // forever or guessing a nav. It reads the context once: no serial retry ladder.
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/ui/context")) {
        const signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        });
      }
      if (url.includes("/ui/bootstrap")) {
        // A bare response wrapped in a promise, not a real Response: undici's
        // body reader never settles under vitest's fake timers, and bootstrap
        // must resolve (context omitted, as a compile failure answers) so the
        // shell reaches its signed-in state and the hanging read is the
        // standalone context read.
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ session: currentSession, context: null }),
          headers: new Headers({ "Content-Type": "application/json" }),
        } as unknown as Response);
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal(
      "AbortSignal",
      {
        timeout: (ms: number) => {
          const controller = new AbortController();
          setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout.", "TimeoutError")), ms);
          return controller.signal;
        },
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    try {
      render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });
      expect(screen.getByText("The workspace could not be loaded")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry connection" })).toBeInTheDocument();
      expect(screen.queryByText("Home")).toBeNull();
      expect(state.replace).not.toHaveBeenCalled();
      const urls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(urls.filter(url => url.includes("/ui/bootstrap"))).toHaveLength(1);
      expect(urls.filter(url => url.includes("/ui/context"))).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a signed-out visitor on a product route to sign-in", async () => {
    currentSession = {
      user: null,
      tenant: null,
      memberships: [],
      csrf_token: "anon-token",
      permissions: [],
    };
    currentContext = null;
    render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
    await waitFor(() => expect(state.replace).toHaveBeenCalled(), { timeout: 8000 });
    expect(screen.queryByRole("navigation", { name: "Product navigation" })).toBeNull();
    const fetchMock = vi.mocked(globalThis.fetch);
    const paths = fetchMock.mock.calls.map(([input]) => String(input));
    expect(paths.some(url => url.includes("/ui/context"))).toBe(false);
  });

  it("browses the Marketplace signed-out without a context", async () => {
    currentSession = {
      user: null,
      tenant: null,
      memberships: [],
      csrf_token: "anon-token",
      permissions: [],
    };
    currentContext = null;
    state.pathname = "/discover";
    render(<ProductAppShell><h1>Discover body</h1></ProductAppShell>);
    await screen.findByText("Discover body");
    const nav = screen.getByRole("navigation", { name: "Product navigation" });
    expect(within(nav).getAllByRole("link").map(link => link.textContent)).toEqual(["Marketplace"]);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");
  });

  it("shows the MyTutorOS logo and no placeholder or upstream name", async () => {
    await renderShell();
    expect(screen.getByRole("link", { name: "MyTutorOS" })).toBeInTheDocument();
    expect(screen.queryByText(/LumaLearn|DeepTutor/)).not.toBeInTheDocument();
  });

  it("applies the scoped product theme class to the shell root", async () => {
    const { container } = render(<ProductAppShell><h1>Home</h1></ProductAppShell>);
    await screen.findByText("Home");
    expect(container.querySelector(".mt-product")).not.toBeNull();
  });

  it("keeps the product theme out of the upstream root layout and inside the product layout", () => {
    const webRoot = process.cwd();
    const root = readFileSync(path.join(webRoot, "app", "layout.tsx"), "utf8");
    const product = readFileSync(path.join(webRoot, "app", "(platform)", "layout.tsx"), "utf8");
    expect(root).not.toContain("mt-product");
    expect(product).toContain("ProductAppShell");
  });
});
