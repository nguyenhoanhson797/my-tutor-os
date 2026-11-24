import { describe, expect, it } from "vitest";

import { applyActivityEvent, type ChatActivityItem } from "@/shared/chat/activity";

function build(seq: number, code: string, payload: Record<string, unknown> = {}) {
  return { seq, type: "status", payload: { code, text: code, ...payload } };
}

describe("the chat timeline shows one row for a course build", () => {
  it("collapses every course_build code into a single row, updated in place", () => {
    let items: ChatActivityItem[] = [];
    items = applyActivityEvent(items, build(1, "course_build.started", { lesson_count: 2 }));
    items = applyActivityEvent(items, build(2, "course_build.lesson", { state: "writing" }));
    items = applyActivityEvent(items, build(3, "course_build.agent", { agent: "lesson-writer" }));
    items = applyActivityEvent(items, build(4, "course_build.usage", { tokens: 10 }));
    const rows = items.filter(item => item.type === "status");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "course_build", text: "Building your course" });
  });

  it("finishes the row when the build is done or cancelled", () => {
    let items: ChatActivityItem[] = [];
    items = applyActivityEvent(items, build(1, "course_build.started"));
    items = applyActivityEvent(items, build(2, "course_build.done", { lessons_done: 2 }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ text: "Course built" });

    let cancelled: ChatActivityItem[] = [];
    cancelled = applyActivityEvent(cancelled, build(1, "course_build.started"));
    cancelled = applyActivityEvent(cancelled, build(2, "course_build.cancelled"));
    expect(cancelled[0]).toMatchObject({ text: "Course build cancelled" });
  });

  it("leaves other status codes as their own rows", () => {
    let items: ChatActivityItem[] = [];
    items = applyActivityEvent(items, build(1, "course_build.started"));
    items = applyActivityEvent(items, build(2, "todo_updated", { text: "Plan: 1 of 2 steps done" }));
    expect(items.map(item => (item.type === "status" ? item.code : item.type))).toEqual([
      "course_build",
      "todo_updated",
    ]);
  });
});
