"use client";

import { Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { fieldClass } from "./control-class";
import { cn } from "./styles";

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  /** The accessible name, and the placeholder unless one is given. */
  label: string;
  placeholder?: string;
  className?: string;
}

/**
 * A search field on the platform `<input type="search">`: the browser renders the clear affordance
 * and announces the control as a search box. It replaces the antd-backed `SearchField` where the
 * route should not carry `@/shared/ui/antd`, and it keeps the same height and field chrome.
 */
export function SearchInput({ value, onChange, label, placeholder, className }: SearchInputProps) {
  const { t } = useTranslation();

  return (
    <span className={cn("relative flex min-w-0 items-center", className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 h-4 w-4 text-[color:var(--color-text-subtle)]"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={event => onChange(event.target.value)}
        className={cn(fieldClass("md", "pl-9 pr-9"), "[&::-webkit-search-cancel-button]:appearance-none")}
      />
      {value ? (
        <button
          type="button"
          aria-label={t("Clear")}
          onClick={() => onChange("")}
          className="absolute right-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </span>
  );
}
