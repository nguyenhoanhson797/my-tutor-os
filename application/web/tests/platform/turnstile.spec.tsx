import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { TurnstileWidget } from "@/features/platform/identity/TurnstileWidget";

// The Turnstile script comes from a third-party host, so it must match a pinned hash.
const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
const INTEGRITY = "sha384-tEHgwSmtHYgFZ1lYlgpfeqIyShuQ1SbUr5489okcBkow2T9xKuW6/BfTG13riIyL";

afterEach(() => {
  cleanup();
  document.querySelectorAll(`script[src="${SRC}"]`).forEach((script) => script.remove());
});

it("loads the Turnstile script with a pinned integrity hash and CORS mode", () => {
  render(<TurnstileWidget siteKey="site-key" />);
  const script = document.querySelector<HTMLScriptElement>(`script[src="${SRC}"]`);
  expect(script).not.toBeNull();
  expect(script?.getAttribute("integrity")).toBe(INTEGRITY);
  expect(script?.getAttribute("crossorigin")).toBe("anonymous");
});
