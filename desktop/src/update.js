/**
 * Update check for the desktop shell.
 *
 * There is no silent auto-updater yet. The shell asks a configured JSON document
 * ({ "version": "0.2.0", "url": "https://...", "notes": "..." }) and tells the user when a
 * newer version exists. No URL means "not configured", never a network call.
 */

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value || "").trim());
  if (!match) return null;
  return match.slice(1, 4).map(Number);
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

async function checkForUpdate({ currentVersion, url, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  if (!url) return { configured: false, available: false };
  let response;
  try {
    response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    return { configured: true, available: false, error: `The update service is unreachable: ${error.message}` };
  }
  if (!response.ok) {
    return { configured: true, available: false, error: `The update service answered ${response.status}.` };
  }
  let body;
  try {
    body = await response.json();
  } catch {
    return { configured: true, available: false, error: "The update service did not return JSON." };
  }
  const latest = body && typeof body.version === "string" ? body.version : "";
  if (!parseVersion(latest)) {
    return { configured: true, available: false, error: "The update service did not name a version." };
  }
  return {
    configured: true,
    available: compareVersions(latest, currentVersion) > 0,
    current: currentVersion,
    latest,
    url: typeof body.url === "string" ? body.url : "",
    notes: typeof body.notes === "string" ? body.notes : "",
  };
}

module.exports = { checkForUpdate, compareVersions, parseVersion };
