/**
 * The marketplace identity as one small state machine: signed out, waiting for the person to
 * approve a code in their browser, or signed in. It is a separate identity from the local
 * product's account (SessionProvider): it never reads or writes it.
 *
 * The device code's secret half never leaves this module; the UI gets only what the person
 * needs to see (the user code and where to enter it).
 */
import type { Account, DeviceCode, Session } from "./contract";
import { createMarketplaceClient, type MarketplaceClient } from "./client";
import { configuredMarketplaceBase, type MarketplaceBase } from "./config";
import {
  isTransientMarketplaceError,
  MarketplaceHttpError,
  MarketplaceSignedOutError,
} from "./errors";
import { pollDeviceSignIn, type DeviceSignInEnd, type PollDeviceSignInOptions } from "./signin";
import type { TokenStorageKind } from "./token-store";
import { chooseMarketplaceTransport, type MarketplaceProblem } from "./transport";

/** Why the person is signed out, when something other than their own choice put them there. */
export type SignedOutNotice =
  | "denied"
  | "expired"
  | "invalid"
  | "unreachable"
  | "busy"
  | "failed"
  | "session-ended";

export interface PendingCode {
  /** What the person types or confirms on the approval page. */
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresInSeconds: number;
}

export type MarketplaceAccountState =
  | { phase: "unavailable"; reason: MarketplaceProblem }
  | { phase: "checking" }
  | { phase: "signed-out"; notice: SignedOutNotice | null }
  | { phase: "requesting" }
  | { phase: "waiting"; code: PendingCode; intervalSeconds: number }
  /** Tokens are held, but the marketplace could not be reached to confirm them. */
  | { phase: "offline" }
  | { phase: "signed-in"; account: Account; session: Session; storage: TokenStorageKind };

export interface MarketplaceAccountController {
  getState(): MarketplaceAccountState;
  subscribe(listener: () => void): () => void;
  /** Looks for stored tokens and confirms them. Runs once; `force` runs it again (retry). */
  restore(force?: boolean): Promise<void>;
  startSignIn(): Promise<void>;
  cancelSignIn(): void;
  signOut(): Promise<void>;
  readonly client: MarketplaceClient | null;
}

export interface MarketplaceAccountDeps {
  base?: MarketplaceBase;
  client?: MarketplaceClient;
  clientId?: string;
  deviceName?: string;
  /** Test seams for the poll loop. */
  poll?: Pick<PollDeviceSignInOptions, "sleep" | "now">;
}

function isDesktopWindow(): boolean {
  return typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent);
}

export function createMarketplaceAccount(deps: MarketplaceAccountDeps = {}): MarketplaceAccountController {
  const desktop = isDesktopWindow();
  // The one place a transport is chosen: the desktop bridge when there is one, the renderer's fetch in
  // a plain browser (development only), nothing in a desktop window that lacks the bridge.
  let client: MarketplaceClient | null = deps.client ?? null;
  let refusal: MarketplaceProblem = "unset";
  if (!client) {
    const choice = chooseMarketplaceTransport({ base: deps.base ?? configuredMarketplaceBase() });
    if (choice.chosen) {
      client = createMarketplaceClient({
        transport: choice.transport,
        clientId: deps.clientId ?? (desktop ? "mytutoros-desktop" : "mytutoros-web"),
      });
    } else {
      refusal = choice.problem;
    }
  }
  const deviceName = deps.deviceName ?? (desktop ? "MyTutorOS desktop" : "MyTutorOS web");

  const listeners = new Set<() => void>();
  let state: MarketplaceAccountState = client
    ? { phase: "checking" }
    : { phase: "unavailable", reason: refusal };
  let restored = false;
  let attempt: AbortController | null = null;

  function set(next: MarketplaceAccountState) {
    state = next;
    listeners.forEach(listener => listener());
  }

  async function loadAccount(active: MarketplaceClient): Promise<void> {
    try {
      // The session confirms the tokens and says when they lapse and on which device; the account
      // the person sees comes from /auth/me, the contract's own answer to "who is this".
      const session = await active.getSession();
      const account = await active.getMe();
      set({ phase: "signed-in", account, session, storage: active.store.kind });
    } catch (error) {
      // Only a refused session signs the person out. Anything else (offline, a 5xx, an answer in
      // a shape this build does not know) leaves the tokens alone and lets them retry.
      if (error instanceof MarketplaceSignedOutError) set({ phase: "signed-out", notice: "session-ended" });
      else set({ phase: "offline" });
    }
  }

  // The client ends the session itself when the service refuses a refresh.
  client?.onSignedOut(() => {
    if (state.phase === "signed-in" || state.phase === "offline" || state.phase === "checking") {
      set({ phase: "signed-out", notice: "session-ended" });
    }
  });

  return {
    client,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async restore(force = false) {
      if (!client || (restored && !force)) return;
      restored = true;
      set({ phase: "checking" });
      // On the desktop the main process owns the address, so only it can say the marketplace is off.
      const problem = await client.availability();
      if (problem) return set({ phase: "unavailable", reason: problem });
      if (!(await client.hasTokens())) return set({ phase: "signed-out", notice: null });
      await loadAccount(client);
    },
    async startSignIn() {
      if (!client || state.phase === "requesting" || state.phase === "waiting") return;
      const controller = new AbortController();
      attempt = controller;
      set({ phase: "requesting" });
      let code: DeviceCode;
      try {
        code = await client.requestDeviceCode(deviceName, controller.signal);
      } catch (error) {
        if (attempt !== controller) return;
        attempt = null;
        const busy = error instanceof MarketplaceHttpError && error.status === 429;
        const failed = error instanceof MarketplaceHttpError && !isTransientMarketplaceError(error);
        set({ phase: "signed-out", notice: busy ? "busy" : failed ? "failed" : "unreachable" });
        return;
      }
      if (attempt !== controller) return;
      set({
        phase: "waiting",
        code: {
          userCode: code.user_code,
          verificationUri: code.verification_uri,
          verificationUriComplete: code.verification_uri_complete,
          expiresInSeconds: code.expires_in,
        },
        intervalSeconds: code.interval,
      });
      let end: DeviceSignInEnd;
      try {
        end = await pollDeviceSignIn({
          ...deps.poll,
          poll: (deviceCode, signal) => client.pollDeviceToken(deviceCode, signal),
          code,
          signal: controller.signal,
          onInterval: seconds => {
            if (attempt === controller && state.phase === "waiting") set({ ...state, intervalSeconds: seconds });
          },
        });
      } catch {
        end = { kind: "unreachable" };
      }
      if (attempt !== controller) return;
      attempt = null;
      switch (end.kind) {
        case "approved":
          set({ phase: "checking" });
          await loadAccount(client);
          return;
        case "cancelled":
          return;
        case "denied":
        case "expired":
        case "invalid":
        case "unreachable":
          set({ phase: "signed-out", notice: end.kind });
          return;
      }
    },
    cancelSignIn() {
      const controller = attempt;
      if (!controller) return;
      attempt = null;
      controller.abort();
      set({ phase: "signed-out", notice: null });
      // A poll may have landed just as the person cancelled: nothing may stay behind.
      void client?.signOut();
    },
    async signOut() {
      attempt?.abort();
      attempt = null;
      await client?.signOut();
      if (client) set({ phase: "signed-out", notice: null });
    },
  };
}

let shared: MarketplaceAccountController | null = null;

/** The one marketplace identity of this page. */
export function marketplaceAccount(): MarketplaceAccountController {
  if (!shared) shared = createMarketplaceAccount();
  return shared;
}
