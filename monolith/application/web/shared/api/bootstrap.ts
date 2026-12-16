import type { SessionView } from "@/shared/contracts/platform";
import type { UiContextView } from "@/shared/contracts/ui-context";

import {
  PlatformApiError,
  SHELL_READ_TIMEOUT_MS,
  generation,
  invalidateSession,
  platformFetch,
  setSession,
} from "./platform";

/** One gate read: the session view plus, when signed in, the compiled shell context. */
export interface BootstrapView {
  session: SessionView;
  context: UiContextView | null;
}

let pending: { version: number; request: Promise<BootstrapView> } | null = null;

/**
 * True when the server has no bootstrap route yet (an older backend), so
 * callers fall back to the serial session-then-context reads.
 */
export function bootstrapUnavailable(cause: unknown): boolean {
  return cause instanceof PlatformApiError && cause.status === 404;
}

/**
 * The shell gate in one request (GET /ui/bootstrap): carries the session view
 * and, when signed in, the compiled shell context, so the shell need not wait
 * on a second serial read. It shares the platform client's 20-second hung-read
 * budget and JSON error decoding; a 401 still ends the session. A 200 whose
 * body is not a bootstrap view is a broken answer, surfaced as a retryable
 * 502 rather than painted as a session.
 *
 * Kept beside (not inside) shared/api/platform.ts: platform.ts is bundled into
 * every route group's initial JS, and this read only runs in the shell gate.
 */
export function loadBootstrap(): Promise<BootstrapView> {
  const version = generation;
  if (pending && pending.version === version) return pending.request;
  let request: Promise<BootstrapView>;
  request = platformFetch<BootstrapView>("/ui/bootstrap", {
    signal: AbortSignal.timeout(SHELL_READ_TIMEOUT_MS),
  })
    .then(value => {
      const view = value as BootstrapView | null;
      if (
        !view ||
        typeof view !== "object" ||
        !("context" in view) ||
        !view.session ||
        typeof view.session !== "object" ||
        !("user" in view.session) ||
        typeof view.session.csrf_token !== "string"
      ) {
        throw new PlatformApiError(502, {
          code: "service_unavailable",
          message: "The service could not complete this request.",
          details: {},
          request_id: "",
        });
      }
      // A session replaced while this read was in flight stays replaced.
      if (generation === version) setSession(view.session);
      return view;
    }, cause => {
      if (cause instanceof PlatformApiError && cause.status === 401) invalidateSession();
      throw cause;
    })
    .finally(() => {
      if (pending?.request === request) pending = null;
    });
  pending = { version, request };
  return request;
}
