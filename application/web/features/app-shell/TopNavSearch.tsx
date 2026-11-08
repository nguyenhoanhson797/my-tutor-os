"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";

import { cn } from "@/shared/ui";

/** Below this width there is no room to expand in place, so the icon opens the search page. */
const INLINE_MIN_WIDTH = 640;

/**
 * Global search as an icon that expands into a field. It sits at the right of
 * the top bar and collapses again on Escape or when it loses focus empty.
 */
export function TopNavSearch() {
  const { t } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function submit() {
    const trimmed = query.trim();
    if (!trimmed) return;
    router.push(`/search?q=${encodeURIComponent(trimmed)}`);
  }

  function close() {
    setOpen(false);
    setQuery("");
  }

  if (!open) {
    return (
      <button
        type="button"
        aria-label={t("Search")}
        onClick={() => {
          if (window.innerWidth < INLINE_MIN_WIDTH) router.push("/search");
          else setOpen(true);
        }}
        className="inline-flex h-control w-control shrink-0 items-center justify-center rounded-nav text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2"
      >
        <Search size={18} aria-hidden />
      </button>
    );
  }

  return (
    <form
      role="search"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
      className={cn(
        "flex h-control w-[min(22rem,40vw)] shrink items-center gap-2 rounded-nav bg-muted px-3 text-foreground",
        "border-control focus-within:shadow-focus",
      )}
    >
      <Search size={16} aria-hidden className="shrink-0 text-muted-foreground" />
      <input
        ref={input}
        type="search"
        aria-label={t("Search courses, lessons, or topics")}
        placeholder={t("Search courses, lessons, or topics...")}
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape") close();
        }}
        onBlur={() => {
          if (!query.trim()) close();
        }}
        className="min-w-0 flex-1 appearance-none border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      <button
        type="button"
        aria-label={t("Close search")}
        onMouseDown={event => event.preventDefault()}
        onClick={close}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
      >
        <X size={14} aria-hidden />
      </button>
    </form>
  );
}
