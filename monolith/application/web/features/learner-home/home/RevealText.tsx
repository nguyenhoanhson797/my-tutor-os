"use client";

import { useEffect, useState } from "react";

/**
 * Reveals a finished answer a few characters at a time.
 *
 * The transport publishes an answer only after the output contract holds, so
 * the text is complete and validated when it arrives. This is the reading
 * cadence on screen, not a claim that the model is still generating: a long
 * answer finishes revealing in about a second, and the composer's status line
 * already reported the work that led to it.
 */
export function RevealText({ text }: { text: string }) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (shown >= text.length) return;
    const step = Math.max(2, Math.ceil(text.length / 45));
    const timer = setTimeout(() => {
      setShown(current => Math.min(text.length, current + step));
    }, 16);
    return () => clearTimeout(timer);
  }, [shown, text.length]);

  return <>{text.slice(0, shown)}</>;
}
