"use client";

/**
 * The agent activity provider (memo §1): `useAgentActivity().openActivity({ scope, id,
 * mode?, preset? })`, mounted once next to the other providers.
 *
 * The drawer is `next/dynamic` with `ssr: false` and is imported only from the opener's render
 * path (memo §8), so no route's first load grows until the drawer is opened. In PR A no product
 * surface mounts the provider or calls `openActivity`; the lab page does, with the fixture adapter.
 */

import dynamic from "next/dynamic";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { ActivityMode, AgentActivityAdapter } from "./adapter";

/** What a view opens: one session, one build task, or the whole list. */
export type ActivityScope = "session" | "task" | "course" | "lesson";

export interface OpenActivityRequest {
  scope: ActivityScope;
  id: string;
  /** The mode pill to preselect; a lesson opener passes `teach`, the build pill `build`. */
  mode?: ActivityMode;
  /** A named preset, e.g. `"build"`: the build opener's filter set. */
  preset?: string;
}

export interface ActivityRequest extends OpenActivityRequest {
  /** Bumped on every open, so opening the same scope twice still remounts the drawer. */
  token: number;
}

export interface AgentActivityContextValue {
  openActivity: (request: OpenActivityRequest) => void;
  closeActivity: () => void;
  /** The currently requested target, or null while closed. */
  request: ActivityRequest | null;
  adapter: AgentActivityAdapter;
}

const AgentActivityContext = createContext<AgentActivityContextValue | null>(null);

const AgentActivityDrawer = dynamic(
  () => import("@/shared/ui/AgentActivityDrawer").then(module => module.AgentActivityDrawer),
  { ssr: false },
);

export interface AgentActivityProviderProps {
  adapter: AgentActivityAdapter;
  children: ReactNode;
}

export function AgentActivityProvider({ adapter, children }: AgentActivityProviderProps) {
  const [request, setRequest] = useState<ActivityRequest | null>(null);
  const token = useRef(0);

  const openActivity = useCallback((next: OpenActivityRequest) => {
    token.current += 1;
    setRequest({ ...next, token: token.current });
  }, []);

  const closeActivity = useCallback(() => setRequest(null), []);

  const value = useMemo<AgentActivityContextValue>(
    () => ({ openActivity, closeActivity, request, adapter }),
    [adapter, closeActivity, openActivity, request],
  );

  return (
    <AgentActivityContext.Provider value={value}>
      {children}
      {request ? (
        <AgentActivityDrawer
          key={request.token}
          adapter={adapter}
          scope={request.scope}
          id={request.id}
          mode={request.mode}
          preset={request.preset}
          onClose={closeActivity}
        />
      ) : null}
    </AgentActivityContext.Provider>
  );
}

/** The opener hook. Throws outside the provider, so a typo fails at mount, not on a click. */
export function useAgentActivity(): AgentActivityContextValue {
  const value = useContext(AgentActivityContext);
  if (!value) {
    throw new Error("useAgentActivity must be used inside <AgentActivityProvider>");
  }
  return value;
}

/**
 * The opener hook without the throw, for shell chrome that also renders
 * outside the provider (signed-out and public pages mount no drawer). The
 * signed-in shell mounts the provider once, so its entry point is always
 * reachable there and absent — never broken — everywhere else.
 */
export function useOptionalAgentActivity(): AgentActivityContextValue | null {
  return useContext(AgentActivityContext);
}
