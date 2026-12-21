import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyActivityEvent,
  countSteps,
  formatDuration,
  type ChatActivityItem,
} from "@/shared/chat/activity";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

afterEach(cleanup);

/** Feed a list of events through the reducer the way the transport does. */
function reduce(events: Parameters<typeof applyActivityEvent>[1][]): ChatActivityItem[] {
  return events.reduce<ChatActivityItem[]>((items, event) => applyActivityEvent(items, event), []);
}

const call = (seq: number, name: string, extra: Record<string, unknown> = {}) => ({
  seq,
  type: "tool_call",
  payload: { call_id: `c${seq}`, name, ...extra },
});

describe("activity reducer", () => {
  it("settles a tool call with its result by call_id", () => {
    const items = reduce([
      call(1, "lesson.read", {
        label: "Reading lesson 'Variables'",
        kind: "read",
        args: "lesson_id=l1",
      }),
      {
        seq: 2,
        type: "tool_result",
        payload: { call_id: "c1", name: "lesson.read", ok: true, summary: "12 blocks", duration_ms: 850 },
      },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: "tool",
      callId: "c1",
      name: "lesson.read",
      label: "Reading lesson 'Variables'",
      kind: "read",
      args: "lesson_id=l1",
      status: "ok",
      summary: "12 blocks",
      durationMs: 850,
    });
    expect(countSteps(items)).toBe(1);
    expect(formatDuration(850)).toBe("850 ms");
    expect(formatDuration(1400)).toBe("1.4 s");
  });

  it("marks a failed result and keeps its summary", () => {
    const items = reduce([
      call(1, "web.search", { label: "Searching the web", kind: "search" }),
      {
        seq: 2,
        type: "tool_result",
        payload: { call_id: "c1", ok: false, summary: "Timed out", duration_ms: 30000 },
      },
    ]);

    expect(items[0]).toMatchObject({ status: "failed", summary: "Timed out" });
  });

  // An older backend publishes a bare call with no call_id, label, kind or
  // result. It must still render as a row, without inventing a result.
  it("renders an old backend's bare tool call with the name as its label", () => {
    const items = reduce([{ seq: 1, type: "tool_call", payload: { name: "lesson.read" } }]);

    expect(items[0]).toMatchObject({
      type: "tool",
      name: "lesson.read",
      label: "lesson.read",
      kind: "other",
      status: "running",
      summary: "",
    });
  });

  it("merges reasoning chunks into one block", () => {
    const items = reduce([
      { seq: 1, type: "thinking", payload: { text: "First " } },
      { seq: 2, type: "thinking", payload: { text: "thought" } },
    ]);

    expect(items).toEqual([
      { type: "thinking", key: "thinking:1", text: "First thought" },
    ]);
  });

  it("keeps status lines and ignores content and unknown types", () => {
    const before = reduce([{ seq: 1, type: "status", payload: { code: "mode_switched", text: "Build mode" } }]);

    expect(before).toEqual([
      { type: "status", key: "status:1", code: "mode_switched", text: "Build mode" },
    ]);
    expect(applyActivityEvent(before, { seq: 2, type: "content", payload: { text: "hi" } })).toBe(before);
    expect(applyActivityEvent(before, { seq: 3, type: "content_delta", payload: { text: "hi" } })).toBe(before);
    expect(applyActivityEvent(before, { seq: 4, type: "mystery", payload: {} })).toBe(before);
    expect(applyActivityEvent(before, { seq: 5, type: "tool_result", payload: {} })).toBe(before);
  });
});

describe("chat timeline", () => {
  const running: ChatActivityItem[] = [
    {
      type: "tool",
      key: "c1",
      callId: "c1",
      name: "lesson.read",
      label: "Reading lesson 'Variables'",
      kind: "read",
      args: "lesson_id=l1",
      status: "running",
      summary: "",
      durationMs: null,
    },
    {
      type: "thinking",
      key: "thinking:2",
      text: "The learner asked about variables.",
    },
    { type: "status", key: "status:3", code: "retry", text: "Retrying once" },
  ];

  it("shows a running row, then its check, summary and duration", async () => {
    const { rerender } = render(<ChatTimeline items={running} running answer="Hello" />);

    expect(screen.getByText("Reading lesson 'Variables'")).toBeInTheDocument();
    expect(screen.getByText("lesson_id=l1")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();

    const done: ChatActivityItem[] = [
      { ...(running[0] as Extract<ChatActivityItem, { type: "tool" }>), status: "ok", summary: "12 blocks", durationMs: 820 },
      running[1]!,
      running[2]!,
    ];
    rerender(<ChatTimeline items={done} running={false} answer="Hello" />);

    // A finished turn folds its rows; opening it shows what settled.
    expect(screen.queryByText("Reading lesson 'Variables'")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "1 step" }));
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.queryByText("Running")).not.toBeInTheDocument();
    expect(screen.getByText(/12 blocks · 820 ms/)).toBeInTheDocument();
  });

  it("reports a failed row without relying on colour", () => {
    render(
      <ChatTimeline
        items={[
          {
            type: "tool",
            key: "c1",
            callId: "c1",
            name: "web.search",
            label: "Searching the web",
            kind: "search",
            args: "",
            status: "failed",
            summary: "Timed out",
            durationMs: 30000,
          },
        ]}
        running={false}
      />,
    );

    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText(/Timed out/)).toBeInTheDocument();
  });

  it("collapses thinking until it is opened", async () => {
    render(<ChatTimeline items={[running[1]!]} running={false} />);

    expect(screen.queryByText("The learner asked about variables.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Thinking..." }));
    expect(screen.getByText("The learner asked about variables.")).toBeInTheDocument();
  });

  // The failure this pins: the steps summary had to be open while the turn ran
  // and fold away after, without losing the rows or the answer.
  it("counts steps, stays open while running and folds after", async () => {
    const items: ChatActivityItem[] = [
      ...running.filter(item => item.type === "tool"),
      {
        type: "tool",
        key: "c2",
        callId: "c2",
        name: "skill.load",
        label: "Loading the starter skill",
        kind: "skill",
        args: "",
        status: "ok",
        summary: "Loaded",
        durationMs: 40,
      },
    ];
    const { rerender } = render(<ChatTimeline items={items} running answer="" />);

    const summary = screen.getByRole("button", { name: "2 steps" });
    expect(summary).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Loading the starter skill")).toBeInTheDocument();

    rerender(<ChatTimeline items={items} running={false} answer="All set" />);

    expect(screen.getByRole("button", { name: "2 steps" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Loading the starter skill")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "2 steps" }));
    expect(screen.getByText("Loading the starter skill")).toBeInTheDocument();
    expect(screen.getByText("All set")).toBeInTheDocument();
  });

  it("renders the answer as Markdown, completing a streaming marker", async () => {
    const { container, rerender } = render(<ChatTimeline items={[]} running answer="Hello **wor" />);
    await waitFor(() => expect(container.querySelector(".whitespace-pre-line")).toBeNull());

    expect(container.querySelector("strong")?.textContent).toBe("wor");
    expect(container.textContent).not.toContain("**");

    rerender(<ChatTimeline items={[]} running={false} answer="Hello **world**" />);
    await waitFor(() => expect(container.querySelector("strong")?.textContent).toBe("world"));
  });

  it("shows no spinner for a call the turn ended without a result", async () => {
    render(
      <ChatTimeline
        items={[{ ...(running[0] as Extract<ChatActivityItem, { type: "tool" }>) }]}
        running={false}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "1 step" }));
    expect(screen.getByText("No result")).toBeInTheDocument();
    expect(screen.queryByText("Done")).not.toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });
});
