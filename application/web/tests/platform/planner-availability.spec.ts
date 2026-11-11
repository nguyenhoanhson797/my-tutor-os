import { describe, expect, it } from "vitest";

import {
  parseAvailability,
  serializeAvailability,
} from "@/features/platform/planner/availability";

// Named failure: the availability payload drifting from the planner API contract
// ([{date, minutes}] with a YYYY-MM-DD date and a numeric minutes value).
describe("serializeAvailability", () => {
  it("turns a filled row into the {date, minutes} payload", () => {
    const payload = serializeAvailability([{ date: "2026-11-01", minutes: 30 }]);

    expect(payload).toStrictEqual([{ date: "2026-11-01", minutes: 30 }]);
    expect(Object.keys(payload[0])).toEqual(["date", "minutes"]);
  });

  it("drops blank and invalid rows and keeps the order of the rest", () => {
    const payload = serializeAvailability([
      { date: "2026-11-03", minutes: 45 },
      { date: "", minutes: 30 },
      { date: "2026-11-04", minutes: null },
      { date: "2026-11-05", minutes: 0 },
      { date: "2026-11-06", minutes: -5 },
      { date: "2026-11-07", minutes: Number.NaN },
      { date: "2026-11-08", minutes: Number.POSITIVE_INFINITY },
      { date: "2026-11-01", minutes: 60 },
    ]);

    expect(payload).toStrictEqual([
      { date: "2026-11-03", minutes: 45 },
      { date: "2026-11-01", minutes: 60 },
    ]);
  });

  it("returns an empty payload when no row is filled in", () => {
    expect(serializeAvailability([])).toStrictEqual([]);
    expect(serializeAvailability([{ date: "", minutes: null }])).toStrictEqual([]);
  });

  it("round-trips saved days through parseAvailability", () => {
    const saved = [
      { date: "2026-11-02", minutes: 90 },
      { date: "2026-11-01", minutes: 30 },
    ];

    expect(serializeAvailability(parseAvailability(saved))).toStrictEqual(saved);
  });
});
