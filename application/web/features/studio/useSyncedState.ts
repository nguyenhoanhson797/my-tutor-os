"use client";

import { useState } from "react";

/**
 * State that follows an external value (a block editor's committed data) but
 * lets the user type ahead of it. React's documented "adjust state when a prop
 * changes" pattern: update during render instead of an effect, so local edits
 * never trigger a cascading render pass.
 */
export function useSyncedState<T>(external: T): [T, (value: T) => void] {
  const [value, setValue] = useState(external);
  const [seen, setSeen] = useState(external);
  if (!Object.is(seen, external)) {
    setSeen(external);
    setValue(external);
  }
  return [value, setValue];
}
