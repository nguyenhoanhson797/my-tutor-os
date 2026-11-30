/**
 * Whether the product's chat surfaces render A2UI (`MYTUTOROS_A2UI`).
 *
 * Read on the server only. A page passes the resolved boolean to its client
 * tree as a prop, so the flag is never inlined into a browser chunk and a build
 * with it off contains no call site that could mount the renderer. Both halves
 * therefore agree by construction: there is one read, on the server.
 *
 * Off by default: a fence in an assistant reply stays the text the learner sees
 * today, and the CopilotKit renderer is not downloaded.
 *
 * The truth table is `parseFlag` in `lib/proxy-policy.ts` and the lab's own
 * check. It is repeated here rather than imported because a product page that
 * reaches `proxy-policy` drags its upstream-call literals into the page graph
 * (`tests/product-upstream-calls.test.ts`).
 */
export function a2uiEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return /^(1|true|yes|on)$/i.test((env.MYTUTOROS_A2UI ?? "").trim());
}
