import test from "node:test";
import assert from "node:assert/strict";

import { a2uiEnabled } from "@/lib/a2ui";

// The web half of the A2UI flag. It is read on the server and passed to the
// client as a boolean, so these are the values a page can ever see.

test("MYTUTOROS_A2UI is off when it is not set", () => {
  assert.equal(a2uiEnabled({}), false);
  assert.equal(a2uiEnabled({ MYTUTOROS_A2UI: "" }), false);
});

test("MYTUTOROS_A2UI is off for anything that is not a yes", () => {
  for (const value of ["0", "false", "no", "off", "2", "enabled"]) {
    assert.equal(a2uiEnabled({ MYTUTOROS_A2UI: value }), false, value);
  }
});

test("MYTUTOROS_A2UI is on for the values the launcher and env files use", () => {
  for (const value of ["1", "true", "TRUE", "yes", "on", " true "]) {
    assert.equal(a2uiEnabled({ MYTUTOROS_A2UI: value }), true, value);
  }
});
