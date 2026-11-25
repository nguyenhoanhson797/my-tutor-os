"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

/** Formatting actions the floating bar may apply. Only a focused editor registers one. */
export interface RichTextFormatTarget {
  bold: () => void;
  italic: () => void;
  underline: () => void;
  strike: () => void;
  code: () => void;
  bulletList: () => void;
  numberedList: () => void;
  link: (url: string) => void;
}

/** What a focused editor hands the floating bar: its actions and where to sit. */
export interface RichTextFormatRegistration {
  target: RichTextFormatTarget;
  /** The selection (or the editor's own box) in viewport coordinates. */
  anchor: () => DOMRect | null;
}

interface FormatContextValue {
  target: RichTextFormatTarget | null;
  register: (registration: RichTextFormatRegistration | null) => void;
  /** Where the bar should sit; null when no editor registered a position. */
  anchor: () => DOMRect | null;
}

const NO_ANCHOR = () => null;

const RichTextFormatContext = createContext<FormatContextValue | null>(null);

/**
 * The one editor that currently has focus. The bar stays hidden while nothing is
 * registered, so the builder has no permanent formatting row.
 */
export function RichTextFormatProvider({ children }: { children: React.ReactNode }) {
  const [registration, setRegistration] = useState<RichTextFormatRegistration | null>(null);
  const register = useCallback(
    (next: RichTextFormatRegistration | null) => setRegistration(next),
    [],
  );
  const anchor = registration?.anchor ?? NO_ANCHOR;
  const value = useMemo<FormatContextValue>(
    () => ({ target: registration?.target ?? null, register, anchor }),
    [registration, register, anchor],
  );
  return (
    <RichTextFormatContext.Provider value={value}>{children}</RichTextFormatContext.Provider>
  );
}

export function useRichTextFormat(): FormatContextValue {
  return (
    useContext(RichTextFormatContext) ?? { target: null, register: () => {}, anchor: NO_ANCHOR }
  );
}
