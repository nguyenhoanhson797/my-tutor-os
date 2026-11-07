"use client";

import { useEffect } from "react";

// Cloudflare Turnstile sign-up challenge. The widget writes its response into
// the enclosing form as `cf-turnstile-response`; AuthPage sends it as challenge_token.
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
// Pinned to the current build of the unversioned v0 path. A Cloudflare update
// fails this check and the widget stops loading; re-pin after reviewing the new file.
const SCRIPT_INTEGRITY = "sha384-tEHgwSmtHYgFZ1lYlgpfeqIyShuQ1SbUr5489okcBkow2T9xKuW6/BfTG13riIyL";

export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  useEffect(() => {
    if (document.querySelector(`script[src="${SCRIPT_SRC}"]`)) return;
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.setAttribute("integrity", SCRIPT_INTEGRITY);
    script.setAttribute("crossorigin", "anonymous");
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }, []);
  return <div className="cf-turnstile" data-sitekey={siteKey} />;
}
