import { PlatformApiError, platformFetch } from "@/shared/api/platform";

/**
 * The account's shell preferences as the API stores them.
 *
 * The wire type is deliberately loose: the server keeps what the picker sent,
 * and the loader normalizes it (a theme id or locale the client no longer
 * knows falls back instead of breaking the page). A missing/null field means
 * "this account never chose", so the device value stands.
 */
export type UiPreferencesWire = {
  theme?: string | null;
  color_mode?: string | null;
  language?: string | null;
  response_language?: string | null;
  code_block_theme?: string | null;
  code_block_show_line_numbers?: boolean | null;
  code_block_wrap_long_lines?: boolean | null;
};

const ENDPOINT = "/ui/preferences";

/**
 * Read the signed-in account's preferences.
 *
 * Returns null when there is no account copy — an older deployment without the
 * route, no session, or a transient failure. The settings page then keeps the
 * device values it already applied at boot, which is the shipped behaviour and
 * what the "Saved on this device" toast describes.
 */
export async function loadUiPreferences(): Promise<UiPreferencesWire | null> {
  try {
    const payload = await platformFetch<{ preferences: UiPreferencesWire | null }>(ENDPOINT);
    return payload.preferences ?? null;
  } catch {
    return null;
  }
}

/**
 * Write the account's preferences.
 *
 * "absent" means there is nowhere account-scoped to write (404: the product API
 * is older than this client; 401: nobody is signed in). The caller keeps the
 * change on the device and says so; any other failure is real and propagates so
 * the page never claims a save that did not happen.
 */
export async function saveUiPreferences(
  prefs: UiPreferencesWire,
): Promise<"server" | "absent"> {
  try {
    await platformFetch(ENDPOINT, { method: "PUT", body: prefs });
    return "server";
  } catch (failure) {
    if (failure instanceof PlatformApiError && (failure.status === 404 || failure.status === 401)) {
      return "absent";
    }
    throw failure;
  }
}
