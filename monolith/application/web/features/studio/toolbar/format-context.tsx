"use client";

import { createContext, useContext, useMemo, useState } from "react";

/** Formatting actions the toolbar may apply. Only a focused editor registers one. */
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

interface FormatContextValue {
  target: RichTextFormatTarget | null;
  register: (target: RichTextFormatTarget | null) => void;
}

const RichTextFormatContext = createContext<FormatContextValue | null>(null);

export function RichTextFormatProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<RichTextFormatTarget | null>(null);
  const value = useMemo<FormatContextValue>(() => ({ target, register: setTarget }), [target]);
  return (
    <RichTextFormatContext.Provider value={value}>{children}</RichTextFormatContext.Provider>
  );
}

export function useRichTextFormat(): FormatContextValue {
  return useContext(RichTextFormatContext) ?? { target: null, register: () => {} };
}
