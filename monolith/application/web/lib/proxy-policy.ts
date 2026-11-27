// Pure request-routing policy for the Next.js middleware (web/proxy.ts).
//
// This module deliberately carries NO dependency on `next/server`: it answers
// "what should happen to this request?" as plain, side-effect-free functions,
// while proxy.ts stays a thin adapter that turns those answers into
// NextResponse objects. Keeping the policy pure means the routing/auth rules
// can be unit-tested in the node harness without booting the Next runtime.

export const LOGIN_PATH = "/login";
export const HANDOFF_PATH = "/handoff";
export const COOKIE_NAME = "dt_token";
export const CODEX_CALLBACK_PATH = "/auth/callback";
export const CODEX_CALLBACK_API_PATH = "/api/auth/openai-codex/callback";
const RETIRED_PAGE_PATHS = new Set(["/partners/groups"]);

export function isCodexCallbackPath(pathname: string): boolean {
  return pathname === CODEX_CALLBACK_PATH;
}

/** Exact retired pages that would otherwise collide with a dynamic route. */
export function isRetiredPagePath(pathname: string): boolean {
  return RETIRED_PAGE_PATHS.has(pathname);
}

/**
 * The A2UI lab (`/lab/*`) is a design-review surface, not a product page.
 *
 * A production build compiles it only when MYTUTOROS_UI_LAB is set at build time
 * (next.config.js swaps the component for a stub otherwise), but a prerendered
 * page that calls notFound() still answers HTTP 200 in Next 16: the 404 only
 * exists in the flight payload. So the status has to be decided here, before
 * the page runs. Dev always serves the lab so it stays reviewable when
 * MYTUTOROS_UI_LAB is off.
 */
export function isUiLabPath(pathname: string): boolean {
  return pathname === "/lab" || pathname.startsWith("/lab/");
}

export function shouldBlockUiLab(
  pathname: string,
  env: { NODE_ENV?: string; MYTUTOROS_UI_LAB?: string } = process.env,
): boolean {
  if (env.NODE_ENV !== "production") return false;
  if (parseFlag(env.MYTUTOROS_UI_LAB)) return false;
  return isUiLabPath(pathname);
}

// Top-level pages of the cloud MVP product. When MYTUTOROS_PRODUCT_ONLY is on,
// every other page is hidden: upstream screens call /api routes that the
// product API does not serve. See docs/implementation/UPSTREAM_CALLS.md.
// The plan's MVP roots are listed first. The older roots stay until the phases
// that replace their pages (Task 1.5 keeps them so nothing reachable breaks).
const PRODUCT_PAGE_ROOTS = new Set([
  "learn",
  "create",
  "discover",
  "courses",
  "paths",
  // Pre-plan stems; next.config redirects them onto the plan's routes.
  "learning-path",
  "planner",
  "progress",
  "notifications",
  "account",
  "workspaces",
  // Settings renders inside the product shell (app/(settings)/layout.tsx).
  "settings",
  "studio",
  "operator",
  "signin",
  "signup",
  "verify-email",
  "recover",
  "invites",
  "organizations",
  "goals",
  "plans",
  "privacy",
  "terms",
  "licenses",
  "platform-admin",
  "course-packages",
]);

// Public roots: a signed-out visitor reaches these and everything under them.
const PUBLIC_PAGE_ROOTS = new Set([
  "discover",
  "courses",
  "paths",
  "creators",
  "organizations",
  "collections",
  "search",
  "recover",
  // Legal pages must be readable before sign-up.
  "privacy",
  "terms",
  "licenses",
]);

export function isProductPagePath(pathname: string): boolean {
  if (pathname === "/") return true;
  const [, root = ""] = pathname.split("/");
  return PRODUCT_PAGE_ROOTS.has(root);
}

// Pages a signed-out visitor must reach. /login and /register redirect to
// /signin and /signup in product-only mode, so they are listed here too.
const PUBLIC_PAGE_PATHS = new Set([
  "/signin",
  "/signup",
  "/verify-email",
  "/login",
  "/register",
]);

/** Auth pages, email verification and invitation links. Exact matches only, except invites. */
export function isPublicPagePath(pathname: string): boolean {
  const [, root = ""] = pathname.split("/");
  return (
    PUBLIC_PAGE_PATHS.has(pathname) ||
    PUBLIC_PAGE_ROOTS.has(root) ||
    pathname === "/invites" ||
    pathname.startsWith("/invites/")
  );
}

/** Framework internals and public files. These stay reachable in product-only mode. */
export function isStaticOrInternalPath(pathname: string): boolean {
  return pathname.startsWith("/_next/") || isPublicFilePath(pathname);
}

/**
 * Pages the product-only switch serves: product pages, public auth pages, and
 * framework or public static files. Every other path (including an upstream
 * dynamic route that happens to end in a static suffix) is a 404.
 */
export function isProductOnlyAllowed(pathname: string): boolean {
  return (
    isProductPagePath(pathname) ||
    isPublicPagePath(pathname) ||
    isStaticOrInternalPath(pathname)
  );
}

/** Truthy spellings used by the MYTUTOROS_* switches. */
export function parseFlag(raw: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test((raw ?? "").trim());
}

// Paths whose responses come from the backend, not the Next app. The middleware
// rewrites these to MYTUTOROS_API_BASE_URL so the browser can use frontend-
// relative URLs (e.g. `:3782/api/...` or `.../ws`) and let the rewrite
// bridge the origin gap.
export function isBackendPath(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    isWebSocketPath(pathname) ||
    pathname.startsWith("/files/")
  );
}

export function isWebSocketPath(pathname: string): boolean {
  return pathname === "/ws" || pathname.startsWith("/ws/");
}

// Public files served from `web/public` (logos, favicons, provider icons, …).
// These must bypass the auth gate even in multi-user mode: the Next image
// optimizer re-fetches a referenced public image over a server-side loopback
// request that carries NO auth cookie, so gating the path bounces that fetch to
// /login and the `<Image>` renders as a broken icon (issue #599 — broken
// logo/banner after login). Public assets are non-sensitive by design.
//
// The exemption is an explicit list: exact file names at the root, plus static
// extensions under the public asset directories. A suffix alone never grants
// it, so a dynamic upstream route such as /settings/z.css stays gated.
const PUBLIC_FILE_PATHS = new Set([
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/logo.png",
  "/logo-ver2.png",
  "/logo_black.png",
  "/banner.png",
  // Generated by app/manifest.ts; browsers request it without cookies.
  "/manifest.webmanifest",
]);
const PUBLIC_ASSET_DIRS = [
  "/brand/",
  "/provider-icons/",
  "/agent-icons/",
  "/knowledge-engine-icons/",
];
const STATIC_ASSET =
  /\.(?:png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|txt|json|map|css|js|wasm)$/i;

export function isPublicFilePath(pathname: string): boolean {
  if (PUBLIC_FILE_PATHS.has(pathname)) return true;
  return (
    PUBLIC_ASSET_DIRS.some((dir) => pathname.startsWith(dir)) &&
    STATIC_ASSET.test(pathname)
  );
}

// Paths the auth gate must never block: the public auth pages, the handoff
// page, Next.js internals, and public files (see isPublicFilePath above).
export function isAuthExempt(pathname: string): boolean {
  return (
    isPublicPagePath(pathname) ||
    pathname === HANDOFF_PATH ||
    isStaticOrInternalPath(pathname)
  );
}

export type TokenState = "missing" | "malformed" | "expired" | "valid";

// Classify the auth cookie WITHOUT trusting its signature — the middleware is a
// cheap front-line gate, not the authority (the backend does real verification
// on every API call). `nowMs` is injected rather than read from the clock so
// the classifier stays pure and testable.
export function classifyToken(
  token: string | undefined,
  nowMs: number,
): TokenState {
  if (!token) return "missing";

  // Expect a JWT: header.payload.signature
  const parts = token.split(".");
  if (parts.length !== 3) return "malformed";

  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf-8"),
    );
    if (payload.exp && nowMs >= payload.exp * 1000) return "expired";
  } catch {
    return "malformed";
  }

  return "valid";
}
