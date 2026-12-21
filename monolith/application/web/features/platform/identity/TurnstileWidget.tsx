"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

// Cloudflare Turnstile sign-up challenge, explicit mode: this module loads the
// script and renders the widget itself, so the token is only ever the one
// Turnstile hands back through its callback.
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
// Pinned to the current build of the unversioned v0 path. A Cloudflare update
// fails this check and the widget stops loading; re-pin after reviewing the new file.
const SCRIPT_INTEGRITY = "sha384-tEHgwSmtHYgFZ1lYlgpfeqIyShuQ1SbUr5489okcBkow2T9xKuW6/BfTG13riIyL";

interface TurnstileOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** What the sign-up form reads: the current token, and a reset after a rejected submit. */
export interface TurnstileHandle {
  token: () => string;
  reset: () => void;
}

export function TurnstileWidget({
  siteKey,
  ref,
}: {
  siteKey: string;
  ref?: Ref<TurnstileHandle>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  // A Turnstile token is single-use and expires; only a fresh callback fills this.
  const token = useRef("");

  useImperativeHandle(
    ref,
    () => ({
      token: () => token.current,
      reset: () => {
        token.current = "";
        if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
      },
    }),
    [],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;

    const expire = () => {
      token.current = "";
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    };

    const render = () => {
      if (cancelled || !window.turnstile) return;
      widgetId.current = window.turnstile.render(container, {
        sitekey: siteKey,
        callback: value => {
          token.current = value;
        },
        "expired-callback": expire,
        "error-callback": expire,
      });
    };

    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (window.turnstile) {
      render();
    } else {
      if (!script) {
        script = document.createElement("script");
        script.src = SCRIPT_SRC;
        script.setAttribute("integrity", SCRIPT_INTEGRITY);
        script.setAttribute("crossorigin", "anonymous");
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", render);
    }

    return () => {
      cancelled = true;
      script?.removeEventListener("load", render);
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
      token.current = "";
    };
  }, [siteKey]);

  return <div ref={containerRef} />;
}
