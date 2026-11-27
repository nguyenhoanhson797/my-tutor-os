import { parseFlag } from "@/lib/proxy-policy";

/**
 * Whether `/lab/generative-ui` may render.
 *
 * The lab is a design-review surface, not a product page: it has no navigation
 * entry, no data, and exists so a spike can be looked at. A production build
 * must not serve it.
 *
 * This function only decides what the page renders: with the flag off the page
 * calls `notFound()`, and next.config.js has already compiled a stub in place
 * of the CopilotKit surface. It does **not** decide the HTTP status — a
 * prerendered page that calls `notFound()` still answers 200 in Next 16, with
 * the 404 living in the flight payload. The status comes from the proxy
 * (`shouldBlockUiLab` in lib/proxy-policy.ts), which 404s `/lab/*` in a
 * production build that did not set the flag.
 *
 * Production is off unless `MYTUTOROS_UI_LAB` is truthy **at build time**,
 * which is how a review build can opt in. A dev server (`next dev`, the test
 * runner) is always on. Note that the page is prerendered, so the flag is read
 * when the build runs, not per request: flipping it at runtime changes nothing
 * until the app is rebuilt — and a review deployment has to set it for the
 * proxy too, or the proxy will 404 the page the build compiled.
 */
export function labRouteEnabled(
  env: { NODE_ENV?: string; MYTUTOROS_UI_LAB?: string } = process.env,
): boolean {
  if (env.NODE_ENV !== "production") return true;
  return parseFlag(env.MYTUTOROS_UI_LAB);
}
