#!/usr/bin/env node
/**
 * Captures the Guided face's notes rail showing the in-view block's private
 * note: 1440 and 390, plus the same rail after stepping to the next block.
 *
 *   node docs/evidence/lesson-guided-fix/capture-notes-rail.mjs http://127.0.0.1:3341
 *
 * It imports the fixture and route mocks from [`capture.mjs`](./capture.mjs), so
 * every `/api/v1/**` request is still fulfilled in the browser: this never signs
 * in, never reads a real session and never writes to an API or a database. Only
 * two things differ: the first two blocks have a note to show, and the tutor
 * lead is `only_when_asked` so stepping to the next block starts no model turn
 * and no shot catches a spinner.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { answer, ROUTE, shot } from "./capture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "../../../monolith/application/web");
const requireFromWeb = createRequire(path.join(WEB, "package.json"));
const { chromium } = requireFromWeb("playwright");

const base = process.argv[2] ?? "http://127.0.0.1:3341";

const NOTES = {
  b01: "The probe opens the lesson. Write what you expect the repo to look like.",
  b02: "Start from app/. The folder is the route; src/ is gone.",
};

function fixture(pathname, search) {
  if (pathname === "/api/v1/lesson-settings") return { view: "tutor", lead: "only_when_asked" };
  return answer(pathname, search, NOTES);
}

async function open(browser, viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ETag: '"fixture"', "Cache-Control": "no-store" },
      body: JSON.stringify(fixture(url.pathname, url.search)),
    });
  });
  await page.goto(`${base}${ROUTE}?mode=tutor`, {
    waitUntil: "domcontentloaded",
    timeout: 600_000,
  });
  await page.getByRole("log", { name: "Tutor conversation" }).waitFor({ timeout: 60_000 });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return { context, page };
}

/** The rail's note editor: the block's first words, its type tag and its note. */
const rail = page => page.getByRole("complementary", { name: "Lesson context" });

async function railShows(page, { title, type, note }) {
  const panel = rail(page);
  await panel.getByText(title, { exact: true }).waitFor({ timeout: 30_000 });
  await panel.getByText(type, { exact: true }).waitFor({ timeout: 30_000 });
  const field = panel.getByRole("textbox", { name: "Note" });
  await field.waitFor();
  const value = await field.inputValue();
  if (value !== note) {
    throw new Error(`the rail's note under "${title}" was ${JSON.stringify(value)}`);
  }
}

const browser = await chromium.launch({ channel: "chrome" });
try {
  // 1440: the map, the transcript and the notes rail are three columns.
  const wide = await open(browser, { width: 1440, height: 900 });
  await railShows(wide.page, { title: "Probe heading", type: "Heading", note: NOTES.b01 });
  console.log("1440 · the rail shows the block in view");
  await shot(wide.page, "after-notes-block-1440.png");

  // Step to the next block: the rail follows the session's visible block.
  await wide.page.getByRole("button", { name: "Start" }).click();
  await railShows(wide.page, { title: "Kick-off", type: "Callout", note: NOTES.b02 });
  if ((await rail(wide.page).getByText("Probe heading", { exact: true }).count()) > 0) {
    throw new Error("the rail still shows the previous block's title");
  }
  console.log("1440 · the rail follows to the next block");
  await shot(wide.page, "after-notes-next-block-1440.png");
  await wide.context.close();

  // 390: the same rail, opened from the header trigger's "Lesson context" sheet.
  const phone = await open(browser, { width: 390, height: 844 });
  await phone.page.getByRole("button", { name: /Lesson context/ }).click();
  const sheet = phone.page.getByRole("dialog", { name: "Lesson context" });
  await sheet.waitFor();
  await sheet.getByText("Notes", { exact: true }).click();
  await sheet.getByText("Probe heading", { exact: true }).waitFor({ timeout: 30_000 });
  const field = sheet.getByRole("textbox", { name: "Note" });
  await field.waitFor();
  if ((await field.inputValue()) !== NOTES.b01) {
    throw new Error("the phone sheet did not show the in-view block's note");
  }
  console.log("390 · the rail in the context sheet");
  await shot(phone.page, "after-notes-block-390.png");
  await phone.context.close();
} finally {
  await browser.close();
}
