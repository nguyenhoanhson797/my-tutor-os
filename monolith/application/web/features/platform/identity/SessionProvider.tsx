"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { PlatformApiError, getSession, invalidateSession, loadSession, platformFetch, setSession, subscribeSession, SHELL_READ_TIMEOUT_MS } from "@/shared/api/platform";
import { bootstrapUnavailable, loadBootstrap } from "@/shared/api/bootstrap";
import type { SessionView } from "@/shared/contracts/platform";
import { seedUiContext } from "@/features/platform/ui-context";

type SessionState = {
  session: SessionView | null;
  loading: boolean;
  error: string | null;
  /** HTTP status behind `error`. Null for network failures. */
  errorStatus: number | null;
  refresh: () => Promise<SessionView>;
  accept: (session: SessionView) => void;
};
const Context = createContext<SessionState | null>(null);

// 401 means there is no session: the visitor is signed out, not failing. Any other failure is an error.
function sessionFailure(cause: unknown) {
  const status = cause instanceof PlatformApiError ? cause.status : null;
  if (status === 401) return { message: null, status };
  return { message: cause instanceof Error ? cause.message : "The session service is unavailable.", status };
}

// On a cold start the window can paint before the local API has bound its socket: the web server
// answers while uvicorn is still starting, so the first session read fails with a network error.
// A short, progressively spaced, strictly bounded ladder heals that race without holding the
// first paint behind a 35-second serial retry budget when the API is genuinely down: the person
// gets the connection card (with Retry) in under two seconds, and the quiet background retry
// still picks up a stack that comes up later without a click.
const INITIAL_RETRY_DELAYS_MS = [0, 400, 1200];
const BACKGROUND_RETRY_DELAY_MS = 10000;

function retryableFailure(failure: { status: number | null }) {
  return failure.status === null || failure.status >= 500;
}

/**
 * One gate attempt: the bootstrap aggregate when the server has it, seeding
 * the shell context it carries so the gate makes one request instead of the
 * serial session-then-context pair. An older backend answers 404 (no such
 * route), and only that answer falls back to the legacy session read — the
 * gate then loads the context standalone exactly as it always has. Every
 * other failure propagates into the same bounded ladder below.
 */
async function attemptLoad(): Promise<SessionView> {
  try {
    const boot = await loadBootstrap();
    if (boot.context) seedUiContext(boot.context);
    return boot.session;
  } catch (cause) {
    if (!bootstrapUnavailable(cause)) throw cause;
    return loadSession(true);
  }
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  // The module-level session survives route-group changes. Starting from it
  // keeps the shell painted while a redundant handshake would otherwise flash
  // "Checking your session…" on every layout mount.
  const cached = getSession();
  const [session, update] = useState<SessionView | null>(cached);
  const [loading, setLoading] = useState(cached === null);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const generation = useRef(0);
  const accept = useCallback((value: SessionView) => {
    generation.current++;
    setSession(value);
    update(value);
    setError(null);
    setErrorStatus(null);
    setLoading(false);
  }, []);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    setErrorStatus(null);
    invalidateSession();
    update(null);
    try {
      const value = await attemptLoad();
      if (current === generation.current) {
        setSession(value);
        update(value);
      }
      return value;
    } catch (cause) {
      if (current === generation.current) {
        invalidateSession();
        update(null);
        const failure = sessionFailure(cause);
        setError(failure.message);
        setErrorStatus(failure.status);
      }
      throw cause;
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeSession(() => update(getSession()));
    const checkedAt = { current: 0 };

    function stopRetrying() {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    }

    // One quiet call every few seconds while the card is up, so a stack that starts slowly still
    // lands on the signed-in shell without the person pressing Retry.
    function scheduleQuietRetry() {
      stopRetrying();
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void attemptLoad()
          .then(value => {
            if (active) accept(value);
          })
          .catch(cause => {
            if (!active) return;
            const failure = sessionFailure(cause);
            if (failure.status === 401) {
              invalidateSession();
              update(null);
              setError(null);
              setErrorStatus(null);
            } else if (retryableFailure(failure)) {
              scheduleQuietRetry();
            }
          });
      }, BACKGROUND_RETRY_DELAY_MS);
    }

    async function loadWithRetry() {
      for (let index = 0; ; index++) {
        try {
          const value = await attemptLoad();
          if (!active) return;
          checkedAt.current = Date.now();
          accept(value);
          return;
        } catch (cause) {
          if (!active) return;
          const failure = sessionFailure(cause);
          if (failure.status === 401) {
            invalidateSession();
            update(null);
            setError(null);
            setErrorStatus(null);
            setLoading(false);
            return;
          }
          const delay = INITIAL_RETRY_DELAYS_MS[index];
          if (retryableFailure(failure) && delay !== undefined) {
            if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
            if (!active) return;
            continue;
          }
          setError(failure.message);
          setErrorStatus(failure.status);
          setLoading(false);
          if (retryableFailure(failure)) scheduleQuietRetry();
          return;
        }
      }
    }

    void loadWithRetry();
    // Window focus revalidates quietly at most once a minute. A forced refresh
    // clears the painted session, which would flash the whole shell empty. The
    // recheck stays a session-only read: it must not recompile the painted nav
    // under the reader; context refresh stays with the gate's own actions.
    const recheck = () => {
      if (Date.now() - checkedAt.current < 60_000) return;
      checkedAt.current = Date.now();
      void platformFetch<SessionView>("/auth/session", { signal: AbortSignal.timeout(SHELL_READ_TIMEOUT_MS) }).then(value => {
        if (active) accept(value);
      }).catch(cause => {
        if (!active) return;
        const failure = sessionFailure(cause);
        if (failure.status === 401) {
          invalidateSession();
          update(null);
        }
        setError(failure.message);
        setErrorStatus(failure.status);
      });
    };
    window.addEventListener("focus", recheck);
    return () => {
      active = false;
      stopRetrying();
      unsubscribe();
      window.removeEventListener("focus", recheck);
    };
  }, [accept]);
  return <Context.Provider value={{ session, loading, error, errorStatus, refresh, accept }}>{children}</Context.Provider>;
}

export function usePlatformSession() {
  const value = useContext(Context);
  if (!value) throw new Error("Product session provider is missing.");
  return value;
}

/**
 * Like usePlatformSession, but returns null outside a provider. Shells that can
 * render in isolation (studio list, loading chrome) use this so a missing
 * provider degrades to an anonymous header instead of a crash.
 */
export function useOptionalPlatformSession() {
  return useContext(Context);
}
