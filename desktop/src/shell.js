/**
 * What counts as the product having painted. Kept as a pure decision so the tests can pin it
 * without a browser: the skeleton that the web app shows while its data calls fail renders a
 * placeholder nav with no links, so only a nav with real links is the product shell. The bare
 * sign-in pages are the product's first screen for a signed-out profile and have no nav.
 */
function classifyShellState({ hasNavLink, hasAuthControl, path } = {}) {
  if (hasNavLink) return "shell";
  if (/^\/(signin|signup|verify-email)/.test(String(path || "")) && hasAuthControl) return "auth";
  return "";
}

module.exports = { classifyShellState };
