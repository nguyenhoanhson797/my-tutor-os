"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { PlatformApiError, getSession, invalidateSession, loadSession, platformFetch, setSession, subscribeSession } from "@/features/platform/api";
import type { SessionView } from "@/features/platform/contracts";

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
      const value = await loadSession();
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
    const initial = loadSession();
    const unsubscribe = subscribeSession(() => update(getSession()));
    const checkedAt = { current: 0 };
    void initial.then(value => {
      if (active) {
        checkedAt.current = Date.now();
        update(value);
        setLoading(false);
      }
    }).catch(cause => {
      if (active) {
        const failure = sessionFailure(cause);
        setError(failure.message);
        setErrorStatus(failure.status);
        setLoading(false);
      }
    });
    // Window focus revalidates quietly at most once a minute. A forced refresh
    // clears the painted session, which would flash the whole shell empty.
    const recheck = () => {
      if (Date.now() - checkedAt.current < 60_000) return;
      checkedAt.current = Date.now();
      void platformFetch<SessionView>("/auth/session").then(value => {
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
