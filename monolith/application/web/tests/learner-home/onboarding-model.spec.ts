import { describe, expect, it } from "vitest";

import { factFor, paceSentence, weekdayName } from "@/features/learner-home/onboarding/facts";
import { STEPS, stepsFor } from "@/features/learner-home/onboarding/steps";
import { shouldAutoStart } from "@/features/learner-home/onboarding/useOnboarding";

const t = ((key: string, values?: Record<string, unknown>) =>
  values
    ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
    : key) as never;

describe("steps", () => {
  it("asks in the spec's order", () => {
    expect(STEPS.map(step => step.id)).toEqual([
      "background",
      "goal",
      "pace",
      "style",
      "content_style",
      "lead",
    ]);
  });

  it("asks only the two settings when personalization is off", () => {
    expect(stepsFor(false).map(step => step.id)).toEqual(["pace", "lead"]);
    expect(stepsFor(true)).toBe(STEPS);
  });
});

describe("factFor", () => {
  it("maps each step to its category and text", () => {
    expect(factFor("background", { step: "background", text: "  I write TypeScript daily " }, t)).toEqual({
      category: "profile",
      text: "I write TypeScript daily",
    });
    expect(factFor("goal", { step: "goal", text: "Learn Rust for work" }, t)).toEqual({
      category: "scope",
      text: "Learn Rust for work",
    });
    expect(factFor("pace", { step: "pace", minutes: 30, weekdays: [4, 0, 2] }, t)).toEqual({
      category: "preferences",
      text: "I study 30 minutes a day on Mon, Wed and Fri.",
    });
    expect(factFor("style", { step: "style", choices: ["reading", "examples"] }, t)).toEqual({
      category: "preferences",
      text: "I learn best with reading and examples.",
    });
  });

  it("says every day when all seven weekdays are chosen", () => {
    expect(paceSentence(45, [0, 1, 2, 3, 4, 5, 6], t)).toBe("I study 45 minutes every day.");
  });

  it("returns null for the lead level and the content style, which are settings and not facts", () => {
    expect(factFor("lead", { step: "lead", level: "only_when_asked" }, t)).toBeNull();
    expect(
      factFor("content_style", { step: "content_style", style: "text_first", note: "no diagrams" }, t),
    ).toBeNull();
  });

  it("returns null for skipped, empty and mismatched answers", () => {
    expect(factFor("background", null, t)).toBeNull();
    expect(factFor("goal", undefined, t)).toBeNull();
    expect(factFor("background", { step: "background", text: "   " }, t)).toBeNull();
    expect(factFor("pace", { step: "pace", minutes: 30, weekdays: [] }, t)).toBeNull();
    expect(factFor("style", { step: "style", choices: [] }, t)).toBeNull();
    expect(factFor("goal", { step: "background", text: "wrong step" }, t)).toBeNull();
  });
});

describe("weekdayName", () => {
  it("counts from Monday, like the planner", () => {
    expect([0, 6].map(day => weekdayName(day, "en"))).toEqual(["Mon", "Sun"]);
    expect(weekdayName(2, "en", "long")).toBe("Wednesday");
  });
});

describe("shouldAutoStart", () => {
  const nothing = { state: null, enrollments: [], goals: [], conversations: [] } as const;

  it("is true only for a brand-new learner", () => {
    expect(shouldAutoStart(nothing)).toBe(true);
    expect(shouldAutoStart({ ...nothing, state: "done" })).toBe(false);
    expect(shouldAutoStart({ ...nothing, state: "skipped" })).toBe(false);
    expect(shouldAutoStart({ ...nothing, enrollments: [{}] })).toBe(false);
    expect(shouldAutoStart({ ...nothing, goals: [{}] })).toBe(false);
    expect(shouldAutoStart({ ...nothing, conversations: [{}] })).toBe(false);
  });
});
