"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { UiContextView } from "@/shared/contracts/ui-context";

import { PlatformApiError, platformFetchConditional } from "@/shared/api/platform";

/**
 * Client store for the compiled shell context. One contract, one fetch: the
 * shell renders modes and sections from the server's compile — there is no
 * client-side role→capability map (09-context-contract.md). Signed-out visitors
 * are a state, not an error; any other failure fails closed (shell error with
 * retry, never a guessed nav).
 */

export class UiContextError extends Error {
  constructor(
    public readonly kind: "signed-out" | "unavailable",
    public readonly status: number | null,
  ) {
    super(kind === "signed-out" ? "No session." : "The UI context service is unavailable.");
    this.name = "UiContextError";
  }
}

let context: UiContextView | null = null;
let pending: Promise<UiContextView> | null = null;
let fetchedAt = 0;
// Bumped by invalidateUiContext(). The hook re-reads on every bump, so a context
// error from before an auth change (the anonymous 401 on the sign-in page) cannot
// outlive the sign-in that makes it obsolete.
let generation = 0;
const listeners = new Set<() => void>();

export function getUiContext(): UiContextView | null {
  return context;
}

/**
 * Store a context the bootstrap aggregate already answered (GET /ui/bootstrap),
 * so the gate paints from it instead of sending the serial second read. The
 * payload's own TTL governs freshness exactly as for a fetched context; a
 * bootstrap that omits the context (signed out, or compilation failed)
 * seeds nothing and the standalone read proceeds as before.
 */
export function seedUiContext(value: UiContextView) {
  context = value;
  fetchedAt = Date.now();
  emit();
}

function getGeneration(): number {
  return generation;
}

export function subscribeUiContext(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit() {
  listeners.forEach(listener => listener());
}

export function invalidateUiContext() {
  context = null;
  pending = null;
  fetchedAt = 0;
  generation += 1;
  emit();
}

async function request(): Promise<UiContextView> {
  try {
    const value = await platformFetchConditional<UiContextView>("/ui/context", context?.etag ?? null);
    if (value === null) {
      if (context) {
        fetchedAt = Date.now();
        return context;
      }
      throw new UiContextError("unavailable", null);
    }
    context = value;
    fetchedAt = Date.now();
    emit();
    return value;
  } catch (cause) {
    if (cause instanceof UiContextError) throw cause;
    if (cause instanceof PlatformApiError && cause.status === 401) {
      context = null;
      fetchedAt = 0;
      emit();
      throw new UiContextError("signed-out", 401);
    }
    throw new UiContextError("unavailable", cause instanceof PlatformApiError ? cause.status : null);
  }
}

/** Fresh within the server's TTL; revalidates with the ETag after that. */
export function loadUiContext(force = false): Promise<UiContextView> {
  if (force) invalidateUiContext();
  if (context && Date.now() - fetchedAt < context.ttl_seconds * 1000) return Promise.resolve(context);
  if (pending) return pending;
  pending = request().finally(() => {
    if (pending) pending = null;
  });
  return pending;
}

export interface UiContextState {
  context: UiContextView | null;
  /** No context and no current failure: the first answer is still in flight. */
  loading: boolean;
  /** A signed-out visitor arrives as `kind: "signed-out"` with no context. */
  error: UiContextError | null;
  refresh: () => Promise<UiContextView>;
}

export interface UiContextOptions {
  /**
   * When false the hook holds its read until it turns true. The product shell
   * passes `!sessionLoading`: on a fresh install the session cookie only exists
   * once /auth/session has answered — the desktop's local owner is created by
   * that very read — so a context request sent before it is anonymous and
   * refused 401, which is the failed first-data call a clean-machine walk
   * records. While held, `loading` stays true, which is the skeleton the shell
   * already paints.
   */
  enabled?: boolean;
}

/**
 * Reads the shared context store and keeps it loaded. The module-level store
 * survives route-group changes, so a shell remount repaints from cache while a
 * redundant fetch would flash the rail empty.
 */
export function useUiContext({ enabled = true }: UiContextOptions = {}): UiContextState {
  const value = useSyncExternalStore(subscribeUiContext, getUiContext, () => null);
  const generation = useSyncExternalStore(subscribeUiContext, getGeneration, () => 0);
  // A failure is tagged with the generation that produced it. A later
  // invalidation (sign-in, sign-out, workspace switch) makes the reason for it
  // possibly gone, so the old failure simply stops matching instead of being
  // reset from inside an effect; the effect below then asks again.
  const [failure, setFailure] = useState<{ generation: number; error: UiContextError } | null>(null);
  const error = failure && failure.generation === generation ? failure.error : null;
  // No context and no current failure is an answer still in flight.
  const loading = value === null && error === null;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadUiContext()
      .then(() => {
        if (active) setFailure(null);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        const next = cause instanceof UiContextError ? cause : new UiContextError("unavailable", null);
        setFailure({ generation: getGeneration(), error: next });
      });
    return () => {
      active = false;
    };
  }, [generation, enabled]);

  const refresh = async () => {
    setFailure(null);
    try {
      return await loadUiContext(true);
    } catch (cause: unknown) {
      const next = cause instanceof UiContextError ? cause : new UiContextError("unavailable", null);
      setFailure({ generation: getGeneration(), error: next });
      throw next;
    }
  };
  return { context: value, loading, error, refresh };
}
