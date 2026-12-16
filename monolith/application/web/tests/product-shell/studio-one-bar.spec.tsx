import "../studio/setup";
import { App } from "antd";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProductAppShell } from "@/features/product-shell/ProductAppShell";
import { StudioCourseShell } from "@/features/studio/StudioCourseShell";
import { invalidateSession } from "@/shared/api/platform";
import { invalidateUiContext } from "@/features/platform/ui-context";
import type { SessionView } from "@/shared/contracts/platform";
import { uiContext } from "@/tests/ui-context/fixtures";

const fixture = vi.hoisted(() => {
  const replace = vi.fn();
  const push = vi.fn();
  return { pathname: "/create/courses/c1/course", replace, router: { replace, push } };
});
vi.mock("next/navigation", () => ({
  usePathname: () => fixture.pathname,
  useRouter: () => fixture.router,
}));
vi.mock("@/context/AppShellContext", () => ({
  useAppShell: () => ({ theme: "snow", setTheme: vi.fn() }),
}));

const signed: SessionView = {
  user: {
    id: "user-1",
    email: "author@example.test",
    display_name: "Avery Author",
    email_verified: true,
  },
  tenant: { id: "tenant-1", name: "Personal", kind: "personal" },
  memberships: [{ tenant_id: "tenant-1", name: "Personal", role: "owner" }],
  csrf_token: "session-token",
  permissions: [],
};

const draft = {
  id: "c1",
  tenant_id: "tenant-1",
  revision: 3,
  title: "Linear algebra",
  description: "",
  modules: [],
  objectives: [],
  prerequisites: [],
};

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function renderStudio(tab: "course" | "builder" | "settings" | "preview") {
  fixture.pathname = `/create/courses/c1/${tab}`;
  return render(
    <App>
      <ProductAppShell>
        <StudioCourseShell courseId="c1">
          <p>{tab} body</p>
        </StudioCourseShell>
      </ProductAppShell>
    </App>,
  );
}

describe("one bar per studio surface", () => {
  beforeEach(() => {
    fixture.pathname = "/create/courses/c1/course";
    fixture.replace.mockClear();
    fixture.router.push.mockClear();
    invalidateSession();
    invalidateUiContext();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/ui/bootstrap")) return json({ session: signed, context: uiContext() });
        if (url.endsWith("/auth/session")) return json(signed);
        if (url.includes("/ui/context")) return json(uiContext());
        if (url.endsWith("/courses/c1")) return json(draft);
        return json({});
      }),
    );
  });
  afterEach(async () => {
    // Antd's menu schedules a state update after the test body. Let it run inside act, then unmount.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    vi.unstubAllGlobals();
  });

  // The failure this pins: the product top bar rendered above the studio bar on
  // Course, Settings and Preview, so the page had two bars and no single banner.
  it.each(["course", "builder", "settings", "preview"] as const)(
    "draws only the studio bar on the %s surface",
    async tab => {
      renderStudio(tab);
      expect(await screen.findByText(`${tab} body`)).toBeInTheDocument();

      const headers = screen.getAllByRole("banner");
      expect(headers).toHaveLength(1);
      const studioBar = headers[0];
      expect(
        within(studioBar).getByRole("navigation", { name: "Course sections" }),
      ).toBeInTheDocument();
      expect(within(studioBar).getByRole("button", { name: "More actions" })).toBeInTheDocument();

      // The product top bar's own search and account triggers are not drawn.
      expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull();
    },
  );

  // The failure this pins: hiding the top bar without moving its destinations,
  // so search, account and notifications became unreachable on the studio.
  it.each(["course", "builder", "settings", "preview"] as const)(
    "keeps search, account, settings and notifications in the overflow on %s",
    async tab => {
      renderStudio(tab);
      expect(await screen.findByText(`${tab} body`)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      const menu = await screen.findByRole("menu");
      for (const name of ["Search the marketplace", "Account", "Settings", "Notifications"]) {
        expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
      }
    },
  );
});
