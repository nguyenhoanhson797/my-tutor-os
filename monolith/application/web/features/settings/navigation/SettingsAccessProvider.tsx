"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { fetchAuthStatus, type AuthStatus } from "@/lib/auth";
import { useSettings } from "@/features/settings/store/SettingsStore";
import {
  PENDING_SETTINGS_ACCESS,
  settingsAccessFromAuthStatus,
  type SettingsAccess,
} from "@/features/settings/navigation/settings-access";

const SettingsAccessContext = createContext<SettingsAccess>(
  PENDING_SETTINGS_ACCESS,
);

/** Resolve settings access once for the entire persistent settings document. */
export function SettingsAccessProvider({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // The legacy-service answer comes from the settings load (a 404 on
  // /api/settings), the same detection the load banner and the save path use.
  const { legacyAvailable } = useSettings();
  const [auth, setAuth] = useState<{ status: AuthStatus | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchAuthStatus().then((status) => {
      if (!cancelled) setAuth({ status });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<SettingsAccess>(
    () =>
      auth
        ? settingsAccessFromAuthStatus(auth.status, legacyAvailable)
        : PENDING_SETTINGS_ACCESS,
    [auth, legacyAvailable],
  );
  return (
    <SettingsAccessContext.Provider value={value}>
      {children}
    </SettingsAccessContext.Provider>
  );
}

export function useSettingsAccess(): SettingsAccess {
  return useContext(SettingsAccessContext);
}
