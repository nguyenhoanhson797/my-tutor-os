"use client";

import { useEffect, useState } from "react";
import { useSyncExternalStore } from "react";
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
const listeners = new Set<() => void>();

export function getUiContext(): UiContextView | null {
  return context;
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
  loading: boolean;
  /** Signed-out is reported through `context === null` with no error. */
  error: UiContextError | null;
  refresh: () => Promise<UiContextView>;
}

/**
 * Reads the shared context store and keeps it loaded. The module-level store
 * survives route-group changes, so a shell remount repaints from cache while a
 * redundant fetch would flash the rail empty.
 */
export function useUiContext(): UiContextState {
  const value = useSyncExternalStore(subscribeUiContext, getUiContext, () => null);
  const [error, setError] = useState<UiContextError | null>(null);
  const [loading, setLoading] = useState(value === null);
  useEffect(() => {
    let active = true;
    loadUiContext()
      .then(() => {
        if (active) {
          setError(null);
          setLoading(false);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof UiContextError ? cause : new UiContextError("unavailable", null));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      return await loadUiContext(true);
    } catch (cause: unknown) {
      const failure = cause instanceof UiContextError ? cause : new UiContextError("unavailable", null);
      setError(failure);
      throw failure;
    } finally {
      setLoading(false);
    }
  };
  return { context: value, loading, error, refresh };
}
