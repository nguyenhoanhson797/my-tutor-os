/**
 * How a marketplace request leaves this page.
 *
 * One interface, `MarketplaceTransport`, chosen once, where the client is built (`chooseMarketplaceTransport`
 * below, called from account-state.ts):
 *
 * - the desktop bridge (transport-desktop.ts) when the preload offers one: the Electron main
 *   process makes the HTTPS call and adds the bearer from its vault. This is the only transport a
 *   packaged build ever uses;
 * - the renderer's own `fetch` (transport-fetch.ts) in a plain browser, for development against the
 *   stub only. It is refused, here and in its own constructor, inside the desktop shell.
 *
 * The interface carries no credential in either direction. A request says how it is authorised
 * (`auth`), never with what; an answer is a status and a parsed body, and a token answer is already
 * reduced to `TokenSummary`. The client (client.ts) therefore never sees an access or refresh token.
 */
import type { MarketplaceBase } from "./config";
import { createMemoryTokenStore } from "./token-store";
import { createDesktopTransport, desktopBridges } from "./transport-desktop";
import { createFetchTransport } from "./transport-fetch";
import { inDesktopShell, type MarketplaceProblem, type MarketplaceTransport } from "./transport-types";

export type {
  MarketplaceProblem,
  MarketplaceTransport,
  TransportAuth,
  TransportReply,
  TransportRequest,
} from "./transport-types";
export { isMarketplacePath } from "./transport-types";


export type TransportChoice =
  | { chosen: true; transport: MarketplaceTransport }
  | { chosen: false; problem: MarketplaceProblem };

export interface ChooseOptions {
  /** The build's address, for the browser-dev transport. The desktop ignores it: main owns the origin. */
  base: MarketplaceBase;
  fetchImpl?: typeof fetch;
}

/**
 * The one place a transport is chosen. The desktop bridge when present; in a plain browser the
 * renderer's fetch; inside the desktop shell without a bridge, nothing: a packaged build must never
 * fall back to a bearer in page JavaScript.
 */
export function chooseMarketplaceTransport(options: ChooseOptions): TransportChoice {
  const bridges = desktopBridges();
  if (bridges) return { chosen: true, transport: createDesktopTransport(bridges) };
  // The shell is here but its bridge is not (an old preload): this build cannot reach the marketplace.
  if (inDesktopShell()) return { chosen: false, problem: "unset" };
  if (options.base.problem !== null) return { chosen: false, problem: options.base.problem };
  return {
    chosen: true,
    transport: createFetchTransport({ baseUrl: options.base.url, store: createMemoryTokenStore(), fetchImpl: options.fetchImpl }),
  };
}
