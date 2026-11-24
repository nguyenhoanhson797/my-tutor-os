import type { AuthStatus } from "@/lib/auth";

export interface SettingsAccess {
  /** False until the backend has resolved the runtime auth mode and account. */
  resolved: boolean;
  /** Admin-owned settings stay hidden on auth failures and for ordinary users. */
  hideAdminOnly: boolean;
  /**
   * Pages that exist only to edit the legacy settings service (providers,
   * model catalog, tools, ...) have nothing to talk to when that service is
   * absent (/api/settings answered 404) and stay hidden until it is known to exist.
   */
  hideLegacyOnly?: boolean;
  /** The self-service learner profile belongs only to learner accounts. */
  showLearnerOnly: boolean;
  /** Ordinary standard/custom accounts may act as authorized guardians. */
  showGuardianOnly: boolean;
}

export const PENDING_SETTINGS_ACCESS: SettingsAccess = {
  resolved: false,
  hideAdminOnly: true,
  hideLegacyOnly: true,
  showLearnerOnly: false,
  showGuardianOnly: false,
};

/** Convert the backend's account identity into the settings visibility model. */
export function settingsAccessFromAuthStatus(
  authStatus: AuthStatus | null,
  /** Whether the legacy settings service exists; null while its load is pending. */
  legacyAvailable: boolean | null = true,
): SettingsAccess {
  const hideLegacyOnly = legacyAvailable !== true;
  if (!authStatus) {
    return { ...PENDING_SETTINGS_ACCESS, hideLegacyOnly, resolved: true };
  }

  const ordinaryAuthenticatedUser = Boolean(
    authStatus.enabled && authStatus.authenticated && !authStatus.is_admin,
  );
  return {
    resolved: true,
    hideAdminOnly: Boolean(authStatus.enabled) && !authStatus.is_admin,
    hideLegacyOnly,
    showLearnerOnly:
      ordinaryAuthenticatedUser && authStatus.preset === "learner",
    showGuardianOnly:
      ordinaryAuthenticatedUser &&
      (authStatus.preset === "standard" || authStatus.preset === "custom"),
  };
}
