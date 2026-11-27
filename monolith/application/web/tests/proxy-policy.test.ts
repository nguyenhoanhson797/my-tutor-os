import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config as proxyConfig, proxy } from "../proxy";

// Unit tests for the pure middleware routing policy (web/lib/proxy-policy.ts).
// The policy is deliberately decoupled from `next/server`, so it can be
// exercised here without booting the Next runtime. proxy.ts itself is a thin
// adapter that maps these decisions onto NextResponse.

import {
  CODEX_CALLBACK_API_PATH,
  CODEX_CALLBACK_PATH,
  HANDOFF_PATH,
  classifyToken,
  isAuthExempt,
  isBackendPath,
  isCodexCallbackPath,
  isProductOnlyAllowed,
  isRetiredPagePath,
  isWebSocketPath,
  shouldBlockUiLab,
} from "../lib/proxy-policy";
import { prepareBackendForwardHeaders } from "../lib/backend-forward";

function makeToken(payload: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256" })}.${encode(payload)}.signature`;
}

test("isBackendPath matches /api and /ws paths only", () => {
  assert.equal(isBackendPath("/api/knowledge-bases"), true);
  assert.equal(isBackendPath("/ws/chat"), true);
  assert.equal(isBackendPath("/chat"), false);
  assert.equal(isBackendPath("/apidocs"), false); // no trailing slash → not backend
  assert.equal(isBackendPath("/logo.png"), false);
  assert.equal(isWebSocketPath("/ws"), true);
  assert.equal(isWebSocketPath("/ws/books"), true);
  assert.equal(isWebSocketPath("/ws-extra"), false);
});

test("large knowledge uploads bypass the buffering proxy", () => {
  const matches = (url: string) =>
    unstable_doesMiddlewareMatch({ config: proxyConfig, url });

  assert.equal(matches("http://localhost/api/knowledge-bases"), false);
  assert.equal(matches("http://localhost/api/knowledge-bases/list"), true);
  assert.equal(
    matches("http://localhost/api/knowledge-bases/my%20kb/upload"),
    false,
  );
  assert.equal(
    matches("http://localhost/api/knowledge-bases/my%20kb/files"),
    true,
  );
  assert.equal(matches("http://localhost/chat"), true);
});

test("backend proxy allows long-running agent requests", () => {
  const nextConfig = require(path.resolve(process.cwd(), "next.config.js")) as {
    experimental?: { proxyTimeout?: number };
  };
  assert.ok(
    (nextConfig.experimental?.proxyTimeout ?? 0) >= 30 * 60 * 1000,
    "proxyTimeout must accommodate long PageIndex and Co-Writer turns",
  );
});

test("isCodexCallbackPath matches only the exact public callback path", () => {
  assert.equal(CODEX_CALLBACK_PATH, "/auth/callback");
  assert.equal(CODEX_CALLBACK_API_PATH, "/api/auth/openai-codex/callback");
  assert.equal(isCodexCallbackPath("/auth/callback"), true);
  assert.equal(isCodexCallbackPath("/auth/callback/"), false);
  assert.equal(isCodexCallbackPath("/auth/callback/extra"), false);
  assert.equal(isCodexCallbackPath("/auth/callback-near"), false);
  assert.equal(isCodexCallbackPath("/Auth/callback"), false);
});

test("retired pages cannot fall through to colliding dynamic routes", () => {
  assert.equal(isRetiredPagePath("/partners/groups"), true);
  assert.equal(isRetiredPagePath("/partners/groups/new"), false);
  assert.equal(isRetiredPagePath("/partners/groups/group-1"), false);
  assert.equal(isRetiredPagePath("/partners/group-1"), false);
});

// The lab page calls notFound(), but a prerendered page still answers 200 in
// Next 16: the 404 lives in the flight payload, not the status line. The proxy
// is what answers 404, and this is the decision it delegates to. Pinned here
// because the page-level tests only prove notFound() was called.
test("a production build without the lab flag 404s the A2UI lab in the proxy", () => {
  const production = { NODE_ENV: "production" };
  assert.equal(shouldBlockUiLab("/lab/generative-ui", production), true);
  assert.equal(shouldBlockUiLab("/lab", production), true);
  assert.equal(shouldBlockUiLab("/lab/anything/else", production), true);

  // Opting in at build time is what lets a review build serve it.
  assert.equal(
    shouldBlockUiLab("/lab/generative-ui", {
      NODE_ENV: "production",
      MYTUTOROS_UI_LAB: "1",
    }),
    false,
  );

  // The dev server (and the test runner) always serve the lab so it can be
  // reviewed without a production build.
  assert.equal(shouldBlockUiLab("/lab/generative-ui", { NODE_ENV: "development" }), false);

  // Nothing else is affected.
  for (const pathname of [
    "/learn/today",
    "/labelled",
    "/labs/x",
    "/",
  ]) {
    assert.equal(shouldBlockUiLab(pathname, production), false, pathname);
  }
});

// The status line itself, through the adapter the app actually serves with.
// The lab page's notFound() runs at build and the flight payload carries
// NEXT_HTTP_ERROR_FALLBACK;404, but Next 16 still writes and serves the
// prerendered shell with status 200 — which is how the route slipped through
// review once. This asserts what a client sees.
test("the proxy answers 404 for the lab and 200 once the lab is opted in", () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousFlag = process.env.MYTUTOROS_UI_LAB;
  const status = (pathname: string) =>
    proxy(new NextRequest(new URL(`http://127.0.0.1${pathname}`))).status;

  try {
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.MYTUTOROS_UI_LAB;
    assert.equal(status("/lab/generative-ui"), 404);
    assert.equal(status("/lab"), 404);
    assert.equal(status("/learn/today"), 200);

    Object.assign(process.env, { MYTUTOROS_UI_LAB: "1" });
    assert.equal(status("/lab/generative-ui"), 200);

    delete process.env.MYTUTOROS_UI_LAB;
    Object.assign(process.env, { NODE_ENV: "development" });
    assert.equal(status("/lab/generative-ui"), 200);
  } finally {
    Object.assign(process.env, { NODE_ENV: previousNodeEnv });
    if (previousFlag === undefined) delete process.env.MYTUTOROS_UI_LAB;
    else Object.assign(process.env, { MYTUTOROS_UI_LAB: previousFlag });
  }
});

test("proxy rewrites the exact callback before backend routing and auth gating", () => {
  const source = readFileSync(path.resolve(process.cwd(), "proxy.ts"), "utf8");
  const callbackBranch = source.indexOf("if (isCodexCallbackPath(pathname))");
  const backendBranch = source.indexOf("if (isBackendPath(pathname))");
  const authGate = source.indexOf("if (!AUTH_ENABLED");

  assert.notEqual(callbackBranch, -1);
  assert.notEqual(backendBranch, -1);
  assert.notEqual(authGate, -1);
  assert.ok(callbackBranch < backendBranch);
  assert.ok(callbackBranch < authGate);
  assert.match(
    source,
    /NextResponse\.rewrite\(\s*new URL\(\s*CODEX_CALLBACK_API_PATH \+ search,\s*API_BASE_URL,?\s*\),?\s*\)/,
  );
});

test("isAuthExempt allows public static assets through the auth gate (issue #599)", () => {
  // The Next image optimizer re-fetches these over a cookie-less loopback; if
  // the gate blocked them the sidebar logo/banner would render broken.
  assert.equal(isAuthExempt("/logo.png"), true);
  assert.equal(isAuthExempt("/banner.png"), true);
  assert.equal(isAuthExempt("/logo_black.png"), true);
  assert.equal(isAuthExempt("/brand/color-logo.png"), true);
  assert.equal(isAuthExempt("/brand/color-word.png"), true);
  assert.equal(isAuthExempt("/brand/black-logo.png"), true);
  assert.equal(isAuthExempt("/brand/favicon-32x32.png"), true);
  assert.equal(isAuthExempt("/apple-touch-icon.png"), true);
  assert.equal(isAuthExempt("/provider-icons/openai.svg"), true);
});

test("isAuthExempt allows auth pages and Next internals", () => {
  assert.equal(isAuthExempt("/login"), true);
  assert.equal(isAuthExempt("/register"), true);
  assert.equal(isAuthExempt("/_next/data/build/chat.json"), true);
  assert.equal(isAuthExempt("/favicon-32x32.png"), true);
});

test("public handoff page is exempt without exposing protected route prefixes", () => {
  assert.equal(isAuthExempt(HANDOFF_PATH), true);
  assert.equal(isAuthExempt("/handoff/extra"), false);
  assert.equal(isAuthExempt("/handoff-lookalike"), false);
});

test("backend forwarding replaces client identity headers with frontend host", () => {
  const headers = prepareBackendForwardHeaders(
    new Headers({
      connection: "keep-alive, x-remove-me",
      cookie: "dt_token=session",
      forwarded: "for=1.2.3.4;host=attacker.example",
      host: "app.example",
      "x-forwarded-for": "1.2.3.4",
      "x-forwarded-host": "attacker.example",
      "x-forwarded-proto": "https",
      "x-real-ip": "1.2.3.4",
      "x-mytutoros-frontend-host": "attacker.example",
      "x-remove-me": "hop-by-hop",
    }),
  );

  assert.equal(headers.get("x-mytutoros-frontend-host"), "app.example");
  assert.equal(headers.get("cookie"), "dt_token=session");
  for (const name of [
    "connection",
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-real-ip",
    "x-remove-me",
  ]) {
    assert.equal(headers.has(name), false, name);
  }
});

test("backend forwarding does not invent a frontend host from the Next URL", () => {
  const headers = prepareBackendForwardHeaders(new Headers({
    "x-forwarded-host": "app.example",
    "x-mytutoros-frontend-host": "app.example",
  }));
  assert.equal(headers.has("x-mytutoros-frontend-host"), false);
});

test("backend forwarding preserves only a valid WebSocket upgrade on /ws", () => {
  const source = new Headers({
    connection: "keep-alive, Upgrade, x-remove-me",
    upgrade: "websocket",
    host: "app.example",
    "sec-websocket-key": "test-key",
    "x-forwarded-for": "1.2.3.4",
    "x-remove-me": "hop-by-hop",
  });
  const websocket = prepareBackendForwardHeaders(source, {
    allowWebSocketUpgrade: true,
  });
  assert.equal(websocket.get("connection"), "Upgrade");
  assert.equal(websocket.get("upgrade"), "websocket");
  assert.equal(websocket.get("sec-websocket-key"), "test-key");
  assert.equal(websocket.get("x-mytutoros-frontend-host"), "app.example");
  assert.equal(websocket.has("x-forwarded-for"), false);
  assert.equal(websocket.has("x-remove-me"), false);

  const http = prepareBackendForwardHeaders(source);
  assert.equal(http.has("connection"), false);
  assert.equal(http.has("upgrade"), false);

  const invalid = prepareBackendForwardHeaders(
    new Headers({ connection: "Upgrade", upgrade: "h2c" }),
    { allowWebSocketUpgrade: true },
  );
  assert.equal(invalid.has("connection"), false);
  assert.equal(invalid.has("upgrade"), false);
});

test("isAuthExempt does NOT exempt protected app routes", () => {
  assert.equal(isAuthExempt("/chat"), false);
  assert.equal(isAuthExempt("/dashboard"), false);
  assert.equal(isAuthExempt("/space/agents"), false);
  assert.equal(isAuthExempt("/knowledge-bases"), false);
});

test("public auth pages pass the auth gate and product-only mode in both modes", () => {
  const publicPages = [
    "/signin",
    "/signup",
    "/verify-email",
    "/login",
    "/register",
    "/invites",
    "/invites/abc123",
  ];
  for (const page of publicPages) {
    assert.equal(isAuthExempt(page), true, `auth gate: ${page}`);
    assert.equal(isProductOnlyAllowed(page), true, `product-only: ${page}`);
  }
});

test("public auth exemptions do not leak to look-alike routes", () => {
  for (const page of ["/signin/reset", "/signupx", "/loginhelp", "/registerx", "/invitesx", "/verify-emailx"]) {
    assert.equal(isAuthExempt(page), false, page);
  }
});

test("static suffixes do not exempt dynamic upstream routes", () => {
  const dynamicRoutes = [
    "/settings/z.css",
    "/settings/z.json",
    "/chat/z.js",
    "/knowledge-bases/z.png",
    "/learn/x.svg",
    "/tutor/x.map",
  ];
  for (const route of dynamicRoutes) {
    assert.equal(isAuthExempt(route), false, `auth gate: ${route}`);
  }
  // Settings is a product root now, so its dynamic routes pass the product
  // gate (Next 404s unknown ones) but still require auth, like /learn/x.svg.
  for (const route of ["/chat/z.js", "/knowledge-bases/z.png"]) {
    assert.equal(isProductOnlyAllowed(route), false, `product-only: ${route}`);
  }
  for (const route of ["/settings/z.css", "/settings/z.json"]) {
    assert.equal(isProductOnlyAllowed(route), true, `product-only: ${route}`);
  }
});

test("public files are exempt by exact name or public asset directory only", () => {
  assert.equal(isAuthExempt("/favicon.ico"), true);
  // Browsers fetch the web app manifest without cookies.
  assert.equal(isAuthExempt("/manifest.webmanifest"), true);
  assert.equal(isProductOnlyAllowed("/manifest.webmanifest"), true);
  assert.equal(isAuthExempt("/favicon-evil.json"), false);
  assert.equal(isAuthExempt("/_next/static/chunk.js"), true);
  assert.equal(isAuthExempt("/settings.json"), false);
  assert.equal(isProductOnlyAllowed("/logo.png"), true);
  assert.equal(isProductOnlyAllowed("/_next/static/chunk.js"), true);
  assert.equal(isProductOnlyAllowed("/settings.json"), false);
});

// Task 1.5 (plan): product and public roots of the MVP route groups.
test("each product root from the plan is allowed in product-only mode", () => {
  const roots = [
    "learn", "discover", "courses", "learning-path", "planner", "progress",
    "notifications", "account", "workspaces", "studio", "operator", "signin", "signup",
    "verify-email", "recover", "invites", "settings",
  ];
  for (const root of roots) {
    assert.equal(isProductOnlyAllowed(`/${root}`), true, `product-only: /${root}`);
    assert.equal(isProductOnlyAllowed(`/${root}/x`), true, `product-only: /${root}/x`);
  }
});

test("each public root is exempt from the auth gate without a session", () => {
  const roots = ["discover", "courses", "creators", "organizations", "collections", "search", "recover"];
  for (const root of roots) {
    assert.equal(isAuthExempt(`/${root}`), true, `auth gate: /${root}`);
    assert.equal(isAuthExempt(`/${root}/x`), true, `auth gate: /${root}/x`);
  }
  assert.equal(isAuthExempt("/create"), false);
  assert.equal(isAuthExempt("/learn"), false);
});

// The consent copy on sign-up links to both documents before an account
// exists: a signed-out visitor must be able to read them in product-only mode.
test("the legal pages are public and served in product-only mode", () => {
  for (const page of ["/privacy", "/terms", "/licenses"]) {
    assert.equal(isAuthExempt(page), true, `auth gate: ${page}`);
    assert.equal(isProductOnlyAllowed(page), true, `product-only: ${page}`);
  }
});

// Learning-path listing pages live under the public market roots like /courses,
// so a product-only deployment must serve them to anonymous and signed-in
// visitors alike (they used to 404 because `paths` was missing from both sets).
test("path listing pages are served anonymously and in product-only mode", () => {
  for (const page of ["/paths", "/paths/x", "/paths/my-learning-path"]) {
    assert.equal(isAuthExempt(page), true, `auth gate: ${page}`);
    assert.equal(isProductOnlyAllowed(page), true, `product-only: ${page}`);
  }
});

// Named failure: these upstream pages render outside the product shell (the admin user list
// shows a false "No users yet"), so a product deployment must keep returning 404 for them.
test("the upstream admin users page and the handoff page are not served in product-only mode", () => {
  for (const page of ["/admin", "/admin/users", "/handoff"]) {
    assert.equal(isProductOnlyAllowed(page), false, `product-only: ${page}`);
  }
});

test("upstream pages hidden by spec C2 return 404 in product-only mode", () => {
  const upstream = [
    "/partners", "/co-writer", "/knowledge-bases", "/memory", "/space",
    "/kanban", "/mcp", "/whisper", "/agents",
  ];
  for (const page of upstream) {
    assert.equal(isProductOnlyAllowed(page), false, `product-only: ${page}`);
    assert.equal(isAuthExempt(page), false, `auth gate: ${page}`);
  }
});

test("classifyToken reports missing for absent or empty cookie", () => {
  const now = 1_000_000_000_000;
  assert.equal(classifyToken(undefined, now), "missing");
  assert.equal(classifyToken("", now), "missing");
});

test("classifyToken reports malformed for non-JWT shapes", () => {
  const now = 1_000_000_000_000;
  assert.equal(classifyToken("a.b", now), "malformed"); // 2 segments
  assert.equal(classifyToken("a.b.c.d", now), "malformed"); // 4 segments
  // Valid 3-segment shape but the payload is not JSON → malformed.
  const notJson = `h.${Buffer.from("not-json").toString("base64url")}.s`;
  assert.equal(classifyToken(notJson, now), "malformed");
});

test("classifyToken honors expiry and accepts unexpired / expiry-less tokens", () => {
  const now = 1_000_000_000_000; // ms
  const nowSec = now / 1000;
  assert.equal(classifyToken(makeToken({ exp: nowSec + 3600 }), now), "valid");
  assert.equal(classifyToken(makeToken({ exp: nowSec - 1 }), now), "expired");
  assert.equal(classifyToken(makeToken({}), now), "valid"); // no exp claim
});
