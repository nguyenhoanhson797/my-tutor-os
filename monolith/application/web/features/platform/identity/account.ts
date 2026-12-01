import type { SessionView } from "@/shared/contracts/platform";

/**
 * True when this surface's data lives in an account the visitor has not
 * connected: no session at all, or the desktop's local owner, whose personal
 * workspace exists before any account. A signed-in real account is the only
 * false.
 */
export function needsAccount(session: SessionView | null): boolean {
  return !session?.user || session.user.local_owner === true;
}
