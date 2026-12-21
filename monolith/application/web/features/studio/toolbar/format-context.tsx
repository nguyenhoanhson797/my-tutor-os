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

/**
 * One control a block editor adds to the floating bar beyond text formatting:
 * a heading level, a list type. The bar stays block-aware without knowing any
 * block type itself; the editor that owns the block describes its controls.
 */
export interface FormatControl {
  id: string;
  /** Accessible name and tooltip, already translated by the editor. */
  label: string;
  /** Short visible text; when absent the label is drawn. */
  text?: string;
  /** Toggle state for controls that pick one value (the current heading level). */
  active?: boolean;
  run: () => void;
}

/** What a focused editor hands the floating bar: its actions and where to sit. */
export interface RichTextFormatRegistration {
  /** Text formatting actions; absent for blocks that are not rich text. */
  target?: RichTextFormatTarget;
  /** The selection (or the editor's own box) in viewport coordinates. */
  anchor: () => DOMRect | null;
  /** Block-specific controls, rendered after the text actions. */
  controls?: FormatControl[];
}

interface FormatContextValue {
  target: RichTextFormatTarget | null;
  controls: FormatControl[];
  register: (registration: RichTextFormatRegistration | null) => void;
  /** Where the bar should sit; null when no editor registered a position. */
  anchor: () => DOMRect | null;
}

const NO_ANCHOR = () => null;
const NO_CONTROLS: FormatControl[] = [];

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
    () => ({
      target: registration?.target ?? null,
      controls: registration?.controls ?? NO_CONTROLS,
      register,
      anchor,
    }),
    [registration, register, anchor],
  );
  return (
    <RichTextFormatContext.Provider value={value}>{children}</RichTextFormatContext.Provider>
  );
}

export function useRichTextFormat(): FormatContextValue {
  return (
    useContext(RichTextFormatContext) ?? {
      target: null,
      controls: NO_CONTROLS,
      register: () => {},
      anchor: NO_ANCHOR,
    }
  );
}
