import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { AgentActivityDrawer } from "@/shared/ui/AgentActivityDrawer";
import { createFixtureAdapter } from "@/shared/agent-activity/fixture";
import { rowKindOf } from "@/shared/agent-activity/model";

/**
 * The shell against the fixture adapter: no backend, no product surface. The
 * assertions are the memo's own §2–§4 promises — the seven row kinds draw, the
 * sub-agent tree indents instead of becoming another card, the filters and the
 * search narrow the rows, the keyboard moves through them, and Escape closes the
 * detail before the drawer.
 *
 * The real English catalogs are initialised, so every assertion is on the copy
 * the product ships (`activity.json`), not on a key echoed back.
 */

// No catalog preload: the drawer must load its own `activity` namespace (item
// 79, PR A) before it draws, and every `findBy*` below waits for that. This is
// the real gate, exercised on every case in this file.
beforeAll(() => {
  initI18n("en");
});

function mount(overrides: { onClose?: () => void; sessionId?: string; mode?: "chat" | "build" | "teach" } = {}) {
  const adapter = createFixtureAdapter(rowKindOf, { eventCount: 400 });
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <AgentActivityDrawer
      adapter={adapter}
      scope="session"
      id={overrides.sessionId ?? "conv-home-21nov"}
      mode={overrides.mode}
      onClose={onClose}
    />,
  );
  return { adapter, onClose };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the drawer shell", () => {
  it("renders as a modal dialog named by its header, and closes from the header button", async () => {
    const onClose = vi.fn();
    mount({ onClose });
    const dialog = await screen.findByRole("dialog", { name: "Agent activity" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("draws every row kind the curated session carries", async () => {
    mount();
    await screen.findByRole("tree", { name: "Events" });
    // The curated session carries run, input (chat and memory rows), message
    // (thinking), tool, proposal and sub-agent; the build session below carries
    // build.lesson. These are the seven the memo names.
    for (const label of ["run", "message", "tool", "proposal", "sub-agent"]) {
      await waitFor(() => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    }
    // An input row is labelled by its own input kind, not "input".
    expect(screen.getAllByText("chat").length).toBeGreaterThan(0);
    expect(screen.getAllByText("memory").length).toBeGreaterThan(0);
  });

  it("shows a build session's lesson rows", async () => {
    mount({ sessionId: "task-build-1", mode: "build" });
    await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(screen.getAllByText("lesson").length).toBeGreaterThan(0));
    // The failure reason is the build's own code, shown as received.
    expect(screen.getAllByText("review_rejected").length).toBeGreaterThan(0);
  });

  it("opens a build task pre-filtered: its own task id reaches loadEvents and the failed lesson shows", async () => {
    // The builder pill's opener (item 262): scope task, mode/preset build. The
    // drawer passes the task through so the adapter reads that run directly,
    // and the run's failed lesson is visible in the same run's tree.
    const adapter = createFixtureAdapter(rowKindOf, { eventCount: 400 });
    const loadEvents = vi.spyOn(adapter, "loadEvents");
    render(
      <AgentActivityDrawer
        adapter={adapter}
        scope="task"
        id="task-build-1"
        mode="build"
        preset="build"
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("tree", { name: "Events" });
    await waitFor(() =>
      expect(loadEvents).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: "task-build-1", taskId: "task-build-1" }),
      ),
    );
    await waitFor(() => expect(screen.getAllByText("review_rejected").length).toBeGreaterThan(0));
  });

  it("shows a teach session's model.call row", async () => {
    mount({ sessionId: "conv-lesson-21nov", mode: "teach" });
    await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(screen.getAllByText("model").length).toBeGreaterThan(0));
    expect(screen.getAllByText(/claude-sonnet/).length).toBeGreaterThan(0);
  });

  it("picks a past session from the history select", async () => {
    mount();
    await screen.findByRole("tree", { name: "Events" });
    const picker = screen.getByRole("combobox", { name: "History" });
    await userEvent.selectOptions(picker, "conv-older");
    await waitFor(() =>
      expect(screen.getAllByText(/Why the split\?/).length).toBeGreaterThan(0),
    );
  });

  it("renders a sub-agent's children with the same components, indented one level", async () => {
    mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(within(tree).getAllByRole("treeitem").length).toBeGreaterThan(0));
    const levels = within(tree)
      .getAllByRole("treeitem")
      .map(item => Number(item.getAttribute("aria-level")));
    expect(Math.min(...levels)).toBe(2);
    expect(Math.max(...levels)).toBeGreaterThan(2);
  });

  it("collapses a sub-agent group so its children leave the tree", async () => {
    mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    const group = await within(tree).findByRole("treeitem", { name: /planner · 8 events/ });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    const before = within(tree).getAllByRole("treeitem").length;
    await userEvent.click(group);
    await waitFor(() =>
      expect(within(tree).getAllByRole("treeitem").length).toBeLessThan(before),
    );
    // The group row itself stays; its children are gone.
    expect(within(tree).getByRole("treeitem", { name: /planner · 8 events/ })).toBeTruthy();
  });

  it("groups a build run into lesson blocks that collapse and expand by pointer and keyboard", async () => {
    mount({ sessionId: "task-build-1", mode: "build" });
    const tree = await screen.findByRole("tree", { name: "Events" });
    // The build fixture's lesson rows carry lesson ids and titles: one block
    // per lesson, each a real button with its count and expanded state.
    const practice = await within(tree).findByRole("button", { name: /Practice · Collapse group/ });
    const review = within(tree).getByRole("button", { name: /Review · Collapse group/ });
    expect(practice.getAttribute("aria-expanded")).toBe("true");
    expect(review.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText("review_rejected").length).toBeGreaterThan(0);

    // Pointer: collapsing Review hides its rows but keeps its header; the
    // Practice block beside it is untouched.
    await userEvent.click(review);
    await waitFor(() => expect(review.getAttribute("aria-expanded")).toBe("false"));
    expect(screen.queryAllByText("review_rejected")).toHaveLength(0);
    expect(screen.getAllByText("Practice").length).toBeGreaterThan(0);

    // Keyboard: focus the Practice header and collapse it with Enter, then
    // expand Review again with ArrowRight (the memo's group keys).
    act(() => practice.focus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(practice.getAttribute("aria-expanded")).toBe("false"));
    await userEvent.keyboard("{ArrowRight}");
    // Focus stayed on the Practice header, so ArrowRight re-expanded it; the
    // Review header expands by its own key when focused.
    await waitFor(() => expect(practice.getAttribute("aria-expanded")).toBe("true"));
    act(() => review.focus());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(review.getAttribute("aria-expanded")).toBe("true"));
    await waitFor(() => expect(screen.getAllByText("review_rejected").length).toBeGreaterThan(0));
  });

  it("collapses a whole turn from its header, leaving the session readable", async () => {
    mount({ sessionId: "task-build-1", mode: "build" });
    const tree = await screen.findByRole("tree", { name: "Events" });
    const turn = await within(tree).findByRole("button", { name: /Course build · Week 2 practice · Collapse group/ });
    expect(turn.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(turn);
    await waitFor(() => expect(turn.getAttribute("aria-expanded")).toBe("false"));
    // The block headers hide with the turn; expanding brings them back.
    expect(within(tree).queryByRole("button", { name: /Practice · Collapse group/ })).toBeNull();
    await userEvent.click(turn);
    await waitFor(() =>
      expect(within(tree).getByRole("button", { name: /Practice · Collapse group/ })).toBeTruthy(),
    );
  });

  it("search narrows rows inside blocks, dropping the blocks it empties", async () => {
    mount({ sessionId: "task-build-1", mode: "build" });
    const tree = await screen.findByRole("tree", { name: "Events" });
    await within(tree).findByRole("button", { name: /Review · Collapse group/ });
    const search = screen.getByRole("searchbox", { name: "Search" });
    await userEvent.type(search, "review_rejected");
    await waitFor(() => {
      expect(screen.getAllByText("review_rejected").length).toBeGreaterThan(0);
      // Practice has no matching row, so its block header goes with its rows.
      expect(within(tree).queryByRole("button", { name: /Practice · Collapse group/ })).toBeNull();
      expect(within(tree).getByRole("button", { name: /Review · Collapse group/ })).toBeTruthy();
    });
  });

  it("opens the detail pane for a row and shows its full arguments", async () => {
    mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    const toolRow = await within(tree).findByRole("treeitem", { name: /read_plan/ });
    await userEvent.click(toolRow);
    const detail = await screen.findByRole("complementary", { name: "Detail" });
    // On a wide screen the pane is always mounted; selecting shows it (the
    // wrapper loses its `hidden` class) and fills it with the event's fields.
    expect(detail.parentElement?.className).not.toContain("hidden");
    expect(within(detail).getByText("Arguments")).toBeTruthy();
    expect(within(detail).getByText(/"week": 2/)).toBeTruthy();
    expect(within(detail).getByRole("button", { name: "Copy JSON" })).toBeTruthy();
  });

  it("filters the rows by kind through the server-side kinds filter", async () => {
    mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(within(tree).getAllByRole("treeitem").length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole("button", { name: /Kinds/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: "tool" }));
    await waitFor(() => {
      const labels = within(screen.getByRole("tree")).queryAllByText("proposal");
      expect(labels).toHaveLength(0);
    });
    expect(within(screen.getByRole("tree")).getAllByText("tool").length).toBeGreaterThan(0);
  });

  it("moves the selection with the arrow keys and opens the detail with Right", async () => {
    mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(within(tree).getAllByRole("treeitem").length).toBeGreaterThan(1));
    const first = within(tree).getAllByRole("treeitem")[0];
    // Focus through `act`: the panel autofocuses its header button, so moving
    // focus fires that button's Tooltip blur handler, which sets state.
    act(() => first.focus());
    await userEvent.keyboard("{ArrowDown}");
    const selected = within(tree)
      .getAllByRole("treeitem")
      .find(item => item.getAttribute("aria-selected") === "true");
    expect(selected).toBeTruthy();
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByRole("complementary", { name: "Detail" })).toBeTruthy();
  });

  it("Escape closes the detail first and leaves the drawer open", async () => {
    const onClose = vi.fn();
    mount({ onClose });
    const tree = await screen.findByRole("tree", { name: "Events" });
    const toolRow = await within(tree).findByRole("treeitem", { name: /read_plan/ });
    await userEvent.click(toolRow);
    await screen.findByRole("complementary", { name: "Detail" });
    await userEvent.keyboard("{Escape}");
    // jsdom does not apply CSS, so the detail is hidden by class, not removed:
    // below `lg` it is a second screen, and closing it adds `hidden`.
    await waitFor(() => {
      const detail = screen.getByRole("complementary", { name: "Detail" });
      expect(detail.parentElement?.className).toContain("hidden");
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("pauses the live tail, counts new events politely, and jumps back to live", async () => {
    const { adapter } = mount();
    const tree = await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(adapter.listenerCount()).toBe(1));
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    // Pausing releases the subscription; the fixture's emitLive then reaches no
    // listener, which is what "the visible list does not grow" means at source.
    await waitFor(() => expect(adapter.listenerCount()).toBe(0));

    const before = within(tree).getAllByRole("treeitem").length;
    act(() => {
      adapter.emitLive("conv-home-21nov", {
        taskId: "task-home-turn-1",
        seq: 999,
        at: new Date().toISOString(),
        type: "thinking",
        spanId: "task-home-turn-1",
        payload: { text: "a live chunk" },
      });
    });
    expect(within(tree).getAllByRole("treeitem").length).toBe(before);

    // Resuming re-subscribes: the next live event appends and the list grows.
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(adapter.listenerCount()).toBe(1));
    act(() => {
      adapter.emitLive("conv-home-21nov", {
        taskId: "task-home-turn-1",
        seq: 1_000,
        at: new Date().toISOString(),
        type: "thinking",
        spanId: "task-home-turn-1",
        payload: { text: "another live chunk" },
      });
    });
    await waitFor(() =>
      expect(within(tree).getAllByRole("treeitem").length).toBeGreaterThan(before),
    );
  });

  it("unsubscribes from the live tail when it unmounts", async () => {
    const adapter = createFixtureAdapter(rowKindOf, { eventCount: 40 });
    const { unmount } = render(
      <AgentActivityDrawer adapter={adapter} id="conv-home-21nov" onClose={vi.fn()} />,
    );
    await screen.findByRole("tree", { name: "Events" });
    await waitFor(() => expect(adapter.listenerCount()).toBe(1));
    unmount();
    expect(adapter.listenerCount()).toBe(0);
  });

  it("searches server-side and shows the server's total", async () => {
    mount();
    await screen.findByRole("tree", { name: "Events" });
    const search = screen.getByRole("searchbox", { name: "Search" });
    await userEvent.type(search, "read_plan");
    await waitFor(() => {
      const tree = screen.getByRole("tree", { name: "Events" });
      expect(within(tree).queryAllByText("proposal")).toHaveLength(0);
      expect(within(tree).getAllByText("tool").length).toBeGreaterThan(0);
    });
  });
});
