const PRODUCT_ROOTS = ["signin", "signup", "workspaces", "learn", "create", "explore", "discover", "courses", "creators", "collections", "search", "learning-path", "planner", "progress", "notifications", "studio", "operator", "paths", "platform-admin", "account", "organizations", "goals", "plans", "privacy", "terms", "licenses", "tutor", "invites", "verify-email", "course-packages"];

export function isPlatformPath(path: string | null): boolean {
  return !!path && PRODUCT_ROOTS.some(root => path === `/${root}` || path.startsWith(`/${root}/`));
}

/** Course-scoped studio pages (`/create/courses/<id>/…`): the studio bar replaces the global top bar there. */
export function isStudioCourseRoute(path: string | null): boolean {
  return !!path && /^\/create\/courses\/[^/]+/.test(path);
}

/**
 * The learner lesson player (`/learn/courses/<enrollment>/lessons/<lesson>`) owns the
 * whole window like the builder: its compact lesson bar replaces the global top bar.
 */
export function isLessonPlayerRoute(path: string | null): boolean {
  return !!path && /^\/learn\/courses\/[^/]+\/lessons\/[^/]+\/?$/.test(path);
}

/** Invitation paths carry a one-time token in the path, so they never become a `next` target. */
export function isInvitePath(path: string | null): boolean {
  return !!path && (path === "/invites" || path.startsWith("/invites/"));
}

/** Sign-in link for a signed-out visitor. Returns to the current page, except for invitations. */
export function signInHref(path: string | null): string {
  if (!path || isInvitePath(path)) return "/signin";
  return `/signin?next=${encodeURIComponent(path)}`;
}

/**
 * Sign-in link that opens the form even for the desktop's signed-in local owner
 * (the `connect` intent): connecting an account must stay reachable even though
 * a plain `/signin` visit redirects a signed-in session to the product.
 */
export function connectSignInHref(path: string | null): string {
  const base = signInHref(path);
  return base === "/signin" ? "/signin?connect=1" : `${base}&connect=1`;
}

export function safeReturnPath(path: string | null): string {
  if (!path || !path.startsWith("/") || path.startsWith("//") || /[\\\s]|%[0-9a-f]{2}/i.test(path)) return "/learn/today";
  const pathname = path.split(/[?#]/)[0];
  // Same guard as the API client: `.`/`..` segments are normalized by the
  // browser/Next, so `/discover/../admin/users` would otherwise pass the
  // product-root allowlist and land on `/admin/users`.
  if (pathname.split("/").some(part => part === "." || part === "..")) return "/learn/today";
  if (!isPlatformPath(pathname) || ["/signin", "/signup"].includes(pathname)) return "/learn/today";
  return path;
}
