"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";

import { cn } from "@/shared/ui";

/** Below this width there is no room to expand in place, so the icon opens the search page. */
const INLINE_MIN_WIDTH = 640;
const LARGE_SCREEN_QUERY = "(min-width: 1024px)";

/** SSR-safe: the persistent field only mounts once the viewport is known large. */
function useLargeScreen() {
  const [large, setLarge] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(LARGE_SCREEN_QUERY);
    const update = () => setLarge(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return large;
}

const subscribeNothing = () => () => undefined;
const isApplePlatform = () => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/**
 * The shortcut the visitor's keyboard actually has. The server snapshot is the
 * non-Apple hint, so the first client render matches the server and the real
 * platform applies after hydration.
 */
function useShortcutHint() {
  return useSyncExternalStore(
    subscribeNothing,
    () => (isApplePlatform() ? "⌘K" : "Ctrl K"),
    () => "Ctrl K",
  );
}

/**
 * Global search over the public marketplace catalog. On large screens the field
 * is always visible with its shortcut hint; below that an icon expands it in
 * place (or opens the search page on narrow phones). ⌘K / Ctrl+K and `/` focus
 * it from anywhere outside a text field. Escape or an empty blur collapses the
 * expanded state only.
 */
export function TopNavSearch() {
  const { t } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const desktopInput = useRef<HTMLInputElement>(null);
  const large = useLargeScreen();
  const shortcutHint = useShortcutHint();

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (large) desktopInput.current?.focus();
        else setOpen(true);
        return;
      }
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        if (large) desktopInput.current?.focus();
        else setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large]);

  function submit() {
    const trimmed = query.trim();
    if (!trimmed) return;
    router.push(`/search?q=${encodeURIComponent(trimmed)}`);
  }

  function close() {
    setOpen(false);
    setQuery("");
  }

  const field = (ref: React.RefObject<HTMLInputElement | null>, persistent: boolean) => (
    <form
      role="search"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
      className={cn(
        "flex h-control w-search shrink items-center gap-2 rounded-nav bg-muted px-3 text-foreground",
        "border-control focus-within:shadow-focus",
        !persistent && "w-full",
      )}
    >
      <Search size={16} aria-hidden className="shrink-0 text-muted-foreground" />
      <input
        ref={ref}
        type="search"
        aria-label={t("Search the marketplace")}
        placeholder={t("Search the marketplace...")}
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Escape" && !persistent) close();
        }}
        onBlur={() => {
          if (!persistent && !query.trim()) close();
        }}
        className="min-w-0 flex-1 appearance-none border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {persistent ? (
        <kbd aria-hidden className="hidden shrink-0 rounded-chip border border-border bg-card px-1.5 text-micro text-muted-foreground xl:inline">
          {shortcutHint}
        </kbd>
      ) : (
        <button
          type="button"
          aria-label={t("Close search")}
          onMouseDown={event => event.preventDefault()}
          onClick={close}
          className="inline-flex size-avatar-xs shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
        >
          <X size={14} aria-hidden />
        </button>
      )}
    </form>
  );

  if (open) {
    return (
      <div className="flex min-w-0 flex-1 items-center sm:flex-none">
        {field(input, false)}
      </div>
    );
  }

  if (large) {
    return <div className="hidden min-w-0 lg:block">{field(desktopInput, true)}</div>;
  }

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
