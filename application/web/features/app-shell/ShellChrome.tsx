"use client";

import { createContext, useContext } from "react";

/**
 * What the shell lends to a page that draws its own header (the course
 * studio): the signed-in account controls and the way to open the rail drawer.
 * It is null outside `AppShell`, so such a header renders without them.
 */
export interface ShellChrome {
  account: React.ReactNode;
  openMenu: () => void;
}

const ShellChromeContext = createContext<ShellChrome | null>(null);

export const ShellChromeProvider = ShellChromeContext.Provider;

export function useShellChrome(): ShellChrome | null {
  return useContext(ShellChromeContext);
}
