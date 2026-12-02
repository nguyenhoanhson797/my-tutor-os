const { test } = require("node:test");
const assert = require("node:assert/strict");

const { classifyShellState } = require("../src/shell");

test("a real shell nav with links is the product", () => {
  assert.equal(classifyShellState({ hasNavLink: true, hasAuthControl: false, path: "/" }), "shell");
  assert.equal(classifyShellState({ hasNavLink: true, hasAuthControl: true, path: "/" }), "shell");
});

test("the loading skeleton's placeholder nav (no links) is not the product", () => {
  // The named first-launch failure: the skeleton renders <nav> with no <a href>, and the old
  // probe counted any nav, so the window was shown on a skeleton whose API was not up yet.
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: false, path: "/" }), "");
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: true, path: "/" }), "");
});

test("a bare sign-out page counts only on the auth routes with a form control", () => {
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: true, path: "/signin" }), "auth");
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: true, path: "/signup" }), "auth");
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: true, path: "/verify-email" }), "auth");
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: true, path: "/settings" }), "");
  assert.equal(classifyShellState({ hasNavLink: false, hasAuthControl: false, path: "/signin" }), "");
});

test("a missing probe is not the product", () => {
  assert.equal(classifyShellState(undefined), "");
  assert.equal(classifyShellState({}), "");
});
