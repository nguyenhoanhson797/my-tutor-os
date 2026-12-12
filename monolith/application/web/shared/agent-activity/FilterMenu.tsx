"use client";

/** A compact checkbox menu for the drawer's kinds and inputs filters. */

import { useState } from "react";
import { ChevronDown } from "lucide-react";

export function FilterMenu<T extends string>({
  label,
  entries,
  selected,
  onChange,
}: {
  label: string;
  entries: readonly { value: T; label: string }[];
  selected: readonly T[];
  onChange: (values: readonly T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        onClick={() => setOpen(current => !current)}
        className="rounded-chip border border-border bg-card px-2.5 py-0.5 text-size-micro text-muted-foreground hover:bg-muted"
      >
        {label} <ChevronDown aria-hidden className="inline h-3 w-3" />
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-10 mt-1 w-44 rounded-card border border-border bg-card p-1 shadow-popover">
          {entries.map(entry => (
            <label
              key={entry.value}
              className="flex items-center gap-2 rounded-control px-2 py-1 text-size-sm text-foreground hover:bg-muted"
            >
              <input
                type="checkbox"
                checked={selected.includes(entry.value)}
                onChange={event =>
                  onChange(
                    event.target.checked
                      ? [...selected, entry.value]
                      : selected.filter(value => value !== entry.value),
                  )
                }
              />
              {entry.label}
            </label>
          ))}
        </div>
      ) : null}
    </span>
  );
}
