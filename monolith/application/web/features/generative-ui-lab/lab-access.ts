import { parseFlag } from "@/lib/proxy-policy";

/**
 * Whether `/lab/generative-ui` may render.
 *
 * The lab is a design-review surface, not a product page: it has no navigation
 * entry, no data, and exists so a spike can be looked at. A production build
 * must not serve it. `notFound()` on the page turns the route into a 404 in the
 * build, and the check lives here so a test can pin it.
 *
 * Production is off unless `MYTUTOROS_UI_LAB` is truthy **at build time**,
 * which is how a review build can opt in. A dev server (`next dev`, the test
 * runner) is always on. Note that the page is prerendered, so the flag is read
 * when the build runs, not per request: flipping it at runtime changes nothing
 * until the app is rebuilt.
 */
export function labRouteEnabled(
  env: { NODE_ENV?: string; MYTUTOROS_UI_LAB?: string } = process.env,
): boolean {
  if (env.NODE_ENV !== "production") return true;
  return parseFlag(env.MYTUTOROS_UI_LAB);
}
