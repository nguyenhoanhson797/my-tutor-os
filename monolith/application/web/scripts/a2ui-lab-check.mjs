#!/usr/bin/env node
/**
 * Item 69 console check for the A2UI lab.
 *
 * Opens /lab/generative-ui in a real Chromium, collects every console message
 * and page error, blocks every non-loopback request (so a stray vendor call
 * fails loudly instead of quietly succeeding), asserts that the fixed sample
 * surface actually rendered from the catalog, and writes screenshots plus a
 * JSON record under docs/evidence/a2ui-lab.
 *
 * Usage (with the dev server already running):
 *   node scripts/a2ui-lab-check.mjs [url]
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://127.0.0.1:3117/lab/generative-ui";
const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const outDir = path.join(repoRoot, "docs/evidence/a2ui-lab");
fs.mkdirSync(outDir, { recursive: true });

const allowedHosts = new Set(["127.0.0.1", "localhost", "::1"]);
const consoleMessages = [];
const pageErrors = [];
const blockedRequests = [];

const executablePath = [
  process.env.LAB_CHROMIUM_PATH,
  path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe"),
  path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1234", "chrome-win64", "chrome.exe"),
].find(candidate => candidate && fs.existsSync(candidate));

const browser = await chromium.launch(executablePath ? { executablePath } : {});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route("**/*", route => {
  const host = new URL(route.request().url()).hostname;
  if (allowedHosts.has(host)) return route.continue();
  blockedRequests.push({ host, url: route.request().url() });
  return route.abort("blockedbyclient");
});

const page = await context.newPage();
page.on("console", message => {
  consoleMessages.push({ type: message.type(), text: message.text() });
});
page.on("pageerror", error => pageErrors.push(String(error)));

await page.goto(url, { waitUntil: "domcontentloaded", timeout: 300_000 });

const chatSection = page.getByLabel("In a chat message");
const lessonSection = page.getByLabel("In a lesson block");
const sample = chatSection.getByText("Your week in learning", { exact: true });
await sample.waitFor({ state: "visible", timeout: 300_000 });

// The bars animate in; a shot taken on the first frame shows an empty plot.
await page.waitForTimeout(3_000);

const surface = {
  chatTitle: await sample.count(),
  lessonTitle: await lessonSection
    .getByText("Your week in learning", { exact: true })
    .count(),
  chart: await chatSection.getByText("Practice minutes", { exact: true }).count(),
  table: await chatSection
    .getByText("Practice: the past tense", { exact: true })
    .count(),
  note: await chatSection
    .getByText("Sample data, rendered on this device.", { exact: false })
    .count(),
};

// Full-page capture on this Chromium leaves the second half blank, so shoot
// one tall viewport instead: the page is short enough by design.
await page.setViewportSize({ width: 1440, height: 1_800 });
await page.screenshot({
  path: path.join(outDir, "lab-generative-ui-1440.png"),
  fullPage: false,
});

await page.setViewportSize({ width: 390, height: 2_600 });
await page.screenshot({
  path: path.join(outDir, "lab-generative-ui-390.png"),
  fullPage: false,
});

const errors = consoleMessages.filter(message => message.type === "error");
const warnings = consoleMessages.filter(message => message.type === "warning");
const rendered = Object.values(surface).every(count => count > 0);
const result = {
  url,
  checkedAt: new Date().toISOString(),
  rendered,
  surface,
  consoleErrors: errors,
  consoleWarnings: warnings,
  pageErrors,
  blockedRequests,
  consoleMessageCount: consoleMessages.length,
};
fs.writeFileSync(path.join(outDir, "console-check.json"), `${JSON.stringify(result, null, 2)}\n`);

console.log(JSON.stringify(result, null, 2));
await browser.close();

if (!rendered || errors.length || pageErrors.length || blockedRequests.length) {
  process.exitCode = 1;
}
