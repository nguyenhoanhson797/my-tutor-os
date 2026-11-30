import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Captures the A2UI overlay set beside the kit's own, at 1440 and 390, in
 * light and dark: the acceptance shots for docs/design/80, step 2.
 *
 * It needs the A2UI lab on a running dev server (the lab is always compiled in
 * dev):
 *
 *   WEB_BASE_URL=http://127.0.0.1:53010 npm run a2ui:shots
 *
 * The lab page hosts both sides: `mytutoros/ui@1` through `MarkdownSurfaces`
 * on the left, the kit's `OverlayPanel` and `Dialog` on the right. The script
 * opens each one and captures the whole viewport, so both sides of a pair share
 * one frame and one scale, then composes the pair with labels (a modal covers
 * the page, so the two states cannot be in one shot).
 *
 * The screenshots are committed to docs/design/screenshots; this file changes
 * no product code.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, "../../../../docs/design/screenshots");
const BASE_URL = process.env.WEB_BASE_URL || "http://127.0.0.1:53010";
const SIZES = [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 },
];
const MODES = ["light", "dark"];

const POPOVER_TRIGGER = '[data-a2ui-lab="surface"] button[data-a2ui-popover-trigger]';
const SURFACE = '[data-a2ui-lab="surface"]';
const NATIVE = '[data-a2ui-lab="native"]';

async function setMode(page, mode) {
  await page.evaluate(value => {
    document.documentElement.dataset.mode = value;
    // The product boundary puts CopilotKit's `.dark` class around the chat
    // when the app is dark; the lab has no boundary, so the capture adds it to
    // the A2UI card, which is exactly where the boundary would mount.
    document
      .querySelector('[data-a2ui-lab="surface"]')
      ?.classList.toggle("dark", value === "dark");
  }, mode);
  await page.waitForTimeout(300);
}

async function closeOverlays(page) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  if (await page.locator('[role="dialog"]').count()) {
    await page.mouse.click(4, 4);
    await page.waitForTimeout(200);
  }
}

async function shot(page) {
  return page.screenshot({ type: "png" });
}

async function compose(sheet, { width, mode, name, left, right, leftLabel, rightLabel }) {
  const background = mode === "dark" ? "#0b0b0c" : "#f4f2ed";
  const ink = mode === "dark" ? "#f4f2ed" : "#171310";
  const column = width < 600;
  const image = (buffer, label) =>
    `<figure style="margin:0;display:flex;flex-direction:column;gap:6px;min-width:0">
       <figcaption style="font:600 13px/1.4 system-ui,sans-serif;letter-spacing:.02em">${label}</figcaption>
       <img alt="${label}" src="data:image/png;base64,${buffer.toString("base64")}"
            style="display:block;width:${column ? width - 28 : width}px;height:auto;border:1px solid rgba(128,128,128,.45)" />
     </figure>`;

  await sheet.setViewportSize({ width: column ? width : width * 2 + 42, height: 800 });
  await sheet.setContent(
    `<!doctype html><html><body style="margin:0;padding:14px;background:${background};color:${ink}">
       <div id="sheet" style="display:flex;flex-direction:${column ? "column" : "row"};gap:14px;align-items:flex-start">
         ${image(left, leftLabel)}
         ${image(right, rightLabel)}
       </div>
     </body></html>`,
  );
  await sheet.evaluate(() =>
    Promise.all(Array.from(document.images, image => image.decode())),
  );
  const box = await sheet.locator("#sheet").boundingBox();
  await sheet.setViewportSize({
    width: column ? width : width * 2 + 42,
    height: Math.ceil((box?.height ?? 300) + 28),
  });
  const target = path.join(OUT_DIR, name);
  await sheet.screenshot({ path: target, fullPage: true });
  console.log(`wrote ${path.relative(process.cwd(), target)}`);
}

async function capture({ browser, viewport, mode }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const sheet = await context.newPage();
  await page.goto(`${BASE_URL}/lab/generative-ui`, { waitUntil: "domcontentloaded" });
  await page.getByText("Pop consistency").waitFor({ timeout: 120_000 });
  await page.getByText("Pop consistency").scrollIntoViewIfNeeded();
  await page.getByText("catalog overlays", { exact: false }).waitFor();
  await setMode(page, mode);
  await page.evaluate(() => document.fonts.ready);

  const suffix = `${viewport.width}-${mode}`;

  // A2UI popover, against the kit's OverlayPanel.
  await page.locator(POPOVER_TRIGGER).click();
  await page.getByText("A floating panel in both themes", { exact: false }).waitFor();
  const popover = await shot(page);
  await closeOverlays(page);

  await page.locator(NATIVE).getByText("Open the panel").click();
  await page.getByText("The kit's panel").waitFor();
  const panel = await shot(page);
  await closeOverlays(page);

  await compose(sheet, {
    width: viewport.width,
    mode,
    name: `a2ui-popover-${suffix}.png`,
    left: popover,
    right: panel,
    leftLabel: "A2UI · Popover (mytutoros/ui@1)",
    rightLabel: "Kit · OverlayPanel",
  });

  // A2UI modal, against the kit's Dialog. The catalog's Modal is the kit's
  // Dialog, so the same role and name identify each state.
  await page.locator(SURFACE).getByText("Open the dialog").click();
  await page.getByRole("dialog", { name: "The kit's dialog" }).waitFor();
  const modal = await shot(page);
  await closeOverlays(page);

  await page.locator(NATIVE).getByText("Open the dialog").click();
  await page.getByRole("dialog", { name: "The kit's dialog" }).waitFor();
  const dialog = await shot(page);
  await closeOverlays(page);

  await compose(sheet, {
    width: viewport.width,
    mode,
    name: `a2ui-modal-${suffix}.png`,
    left: modal,
    right: dialog,
    leftLabel: "A2UI · Modal (kit Dialog)",
    rightLabel: "Kit · Dialog",
  });

  const open = await page.locator('[role="dialog"]').count();
  if (open) throw new Error(`an overlay stayed open after capture (${open})`);
  await context.close();
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();
try {
  for (const viewport of SIZES) {
    for (const mode of MODES) {
      await capture({ browser, viewport, mode });
    }
  }
} finally {
  await browser.close();
}
