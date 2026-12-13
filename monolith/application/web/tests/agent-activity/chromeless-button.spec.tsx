import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChromelessActivityButton } from "@/shared/agent-activity/ChromelessActivityButton";
import { CourseActivityEntry } from "@/features/studio/course-build/CourseActivityEntry";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

const state = vi.hoisted(() => ({
  provider: true as boolean,
  request: null as null | { scope: string; id: string; mode?: string; preset?: string },
  openActivity: vi.fn(),
  platformFetch: vi.fn(),
}));

vi.mock("@/shared/agent-activity/AgentActivityProvider", () => ({
  useOptionalAgentActivity: () =>
    state.provider
      ? {
          openActivity: state.openActivity,
          closeActivity: vi.fn(),
          request: state.request ? { ...state.request, token: 1 } : null,
          adapter: undefined,
        }
      : null,
}));

vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: state.platformFetch,
}));

const TASK = "33333333-3333-4333-8333-333333333333";
const COURSE = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  state.provider = true;
  state.request = null;
  state.openActivity.mockReset();
  state.platformFetch.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ChromelessActivityButton", () => {
  it("is a real labelled button that opens the request it was given", async () => {
    render(
      <ChromelessActivityButton
        request={{ scope: "task", id: TASK, mode: "build", preset: "build" }}
      />,
    );
    const button = screen.getByRole("button", { name: "Open agent activity" });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button);
    expect(state.openActivity).toHaveBeenCalledWith({
      scope: "task",
      id: TASK,
      mode: "build",
      preset: "build",
    });
  });

  it("activates from the keyboard", async () => {
    render(<ChromelessActivityButton request={{ scope: "session", id: "" }} />);
    const button = screen.getByRole("button", { name: "Open agent activity" });
    await act(async () => {
      button.focus();
    });
    await userEvent.keyboard("{Enter}");
    expect(state.openActivity).toHaveBeenCalledWith({ scope: "session", id: "" });
  });

  it("reports expanded only while its own request is the open one", () => {
    state.request = { scope: "task", id: TASK, mode: "build", preset: "build" };
    render(
      <ChromelessActivityButton
        request={{ scope: "task", id: TASK, mode: "build", preset: "build" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Open agent activity" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("renders nothing without the provider, like the top-bar entry", () => {
    state.provider = false;
    render(<ChromelessActivityButton request={{ scope: "session", id: "" }} />);
    expect(screen.queryByRole("button", { name: "Open agent activity" })).toBeNull();
  });
});

describe("CourseActivityEntry (studio bar)", () => {
  it("routes like the pill when the course has a latest build task", async () => {
    let resolveFetch: (value: unknown) => void = () => undefined;
    state.platformFetch.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve as (value: unknown) => void;
        }),
    );
    render(<CourseActivityEntry courseId={COURSE} />);
    await waitFor(() =>
      expect(state.platformFetch).toHaveBeenCalledWith(`/agent/courses/${COURSE}/build`),
    );
    await act(async () => {
      resolveFetch({ build: { id: TASK } });
    });
    await userEvent.click(screen.getByRole("button", { name: "Open agent activity" }));
    expect(state.openActivity).toHaveBeenCalledWith({
      scope: "task",
      id: TASK,
      mode: "build",
      preset: "build",
    });
  });

  it("falls back to the session-scoped open when the course was never built", async () => {
    let resolveFetch: (value: unknown) => void = () => undefined;
    state.platformFetch.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve as (value: unknown) => void;
        }),
    );
    render(<CourseActivityEntry courseId={COURSE} />);
    await waitFor(() =>
      expect(state.platformFetch).toHaveBeenCalledWith(`/agent/courses/${COURSE}/build`),
    );
    await act(async () => {
      resolveFetch({ build: null });
    });
    await userEvent.click(screen.getByRole("button", { name: "Open agent activity" }));
    expect(state.openActivity).toHaveBeenCalledWith({ scope: "session", id: "" });
  });
});
