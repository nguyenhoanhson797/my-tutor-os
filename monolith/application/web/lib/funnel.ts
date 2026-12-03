import { platformFetch } from "@/shared/api/platform";
import { browserStorage } from "@/shared/storage";

import { randomUuid } from "./random-uuid";

/**
 * The browser half of the page-level funnel (item 5, phase 2). The server half is
 * `mytutoros/platform/funnel` (item 5, phase 1): one closed vocabulary — `page_view` —
 * one batch per request, and a `{accepted}` answer.
 *
 * A screen is the route path the client serves. `visit_id` is one opaque key per tab,
 * so a visit's rows order without touching the auth session; the server stamps
 * `user_id` only when the request carries a signed-in session, which is why the
 * anonymous signup screen needs no special case. The request goes through
 * `platformFetch`, the product client that carries the session cookie and the CSRF
 * header this endpoint checks.
 *
 * Reporting is best-effort by contract: it is queued behind the current turn, so the
 * thing the person asked for is always issued first, and every failure is swallowed.
 * A screen never changes what it does because a funnel event could not be sent, and a
 * missing event reads as "unknown" in the week-one numbers rather than as a broken page.
 */
const VISIT_KEY = "mytutoros.funnelVisit";
const VISIT_ID = /^[A-Za-z0-9_-]{8,64}$/;
/** The only name the endpoint accepts today; a new name is a backend migration first. */
const PAGE_VIEW = "page_view";

/** Flat scalars only, the shape `funnel.service` validates. No user content, ever. */
export type FunnelProps = Record<string, string | number | boolean | null>;

let mintedVisit: string | null = null;
const reportedThisTurn = new Set<string>();

/**
 * One visit key per tab: `sessionStorage` survives a reload, so a visit keeps its
 * ordering, and a new tab starts a new visit. A browser that denies storage still gets
 * one key for this page load instead of a fresh key per event.
 */
function visitId(): string {
  const stored = browserStorage.readRaw("session", VISIT_KEY);
  if (stored && VISIT_ID.test(stored)) return stored;
  mintedVisit ??= `v-${randomUuid()}`;
  browserStorage.writeRaw("session", VISIT_KEY, mintedVisit);
  return mintedVisit;
}

function report(screen: string, props?: FunnelProps): void {
  if (!screen.startsWith("/")) return;
  queueMicrotask(() => {
    try {
      void platformFetch("/funnel/events", {
        method: "POST",
        body: {
          events: [
            {
              event_type: PAGE_VIEW,
              screen,
              visit_id: visitId(),
              ...(props ? { props } : {}),
            },
          ],
        },
      }).catch(() => {
        // Best-effort by contract; see the module comment.
      });
    } catch {
      // A synchronous throw is the same contract: the screen carries on.
    }
  });
}

/** Report that this visit reached `screen`, a bare route path such as `/signup`. */
export function recordFunnelPageView(screen: string): void {
  // React Strict Mode mounts an effect twice in development. The second call in the
  // same turn is the same view, not a second one.
  if (reportedThisTurn.has(screen)) return;
  reportedThisTurn.add(screen);
  queueMicrotask(() => reportedThisTurn.delete(screen));
  report(screen);
}

/**
 * Report a click on the in-product feedback link, on the screen it happened on. The
 * name stays `page_view` — the feedback link is the last thing a visit did on that
 * screen — and the prop marks the row so the week-one SQL can count it apart.
 */
export function recordFunnelFeedbackClick(screen: string): void {
  report(screen, { link: "feedback" });
}
