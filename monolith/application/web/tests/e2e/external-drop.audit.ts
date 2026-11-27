// Manual audit, run by no suite: vitest only includes tests/**/*.spec.ts(x),
// check:fast never invokes Playwright, and check-pr runs neither. This file
// documents a real-browser check; the regression tests for the drop guard live
// in tests/studio/asset-drop.spec.tsx, which does run.
//
//   WEB_BASE_URL=http://127.0.0.1:47010 npx playwright test --project=ui-audit tests/e2e/external-drop.audit.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * What a page-side listener saw for the last drop. Chromium does not perform
 * its "navigate to the dropped file" default for a CDP-dispatched drag (checked
 * against an unguarded page), so the property that suppresses the navigation is
 * the drop being cancelled — that is what this file asserts, with an unguarded
 * page as the control so a green run cannot mean nothing.
 */
type DropProbe = { prevented: boolean; files: number } | null;

declare global {
  interface Window {
    __lastDrop?: DropProbe;
  }
}

/**
 * A real Chromium file drag: CDP builds the DataTransfer from the file path,
 * the same way an OS drop does, instead of a hand-built synthetic event.
 */
async function dragFileOnto(
  page: Page,
  file: string,
  point: { x: number; y: number },
): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  try {
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await client.send("Input.dispatchDragEvent", { type, x: point.x, y: point.y, data });
    }
  } finally {
    await client.detach();
  }
}

async function watchDrops(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__lastDrop = null;
    window.addEventListener("drop", event => {
      window.__lastDrop = {
        prevented: event.defaultPrevented,
        files: event.dataTransfer?.files.length ?? 0,
      };
    });
  });
}

/** Let a control page receive drops without cancelling them. */
async function acceptDrags(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.addEventListener("dragover", event => event.preventDefault());
  });
}

/**
 * A drop is only delivered to a target whose dragover was cancelled, and the
 * guard registers its listeners after the layout hydrates. This waits for the
 * guard to be live by dispatching a real file dragover and watching for the
 * cancellation the guard itself performs.
 */
async function waitForGuard(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["probe"], "probe.png", { type: "image/png" }));
      const event = new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    },
    undefined,
    { timeout: 15_000 },
  );
}

function pngFile(): { file: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtos-drop-"));
  const file = path.join(dir, "dropped.png");
  fs.writeFileSync(
    file,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  return { file, dir };
}

test("a file dropped outside an upload surface is cancelled, so the window does not navigate", async ({
  page,
}) => {
  // The guard is mounted by the root layout, so any page carries it. Stubbing
  // the API keeps the sign-in screen from waiting on a backend.
  await page.route("**/api/**", route => route.fulfill({ status: 401, json: {} }));
  await page.goto("/signin", { waitUntil: "domcontentloaded" });
  await waitForGuard(page);

  const before = page.url();
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const point = { x: 40, y: viewport.height - 40 };
  // The point must sit on the page background, not on an upload surface.
  expect(
    await page.evaluate(
      p => {
        const element = document.elementFromPoint(p.x, p.y);
        return element !== null && element.closest("[data-asset-drop]") === null;
      },
      point,
    ),
  ).toBe(true);

  const { file, dir } = pngFile();
  try {
    await watchDrops(page);
    await dragFileOnto(page, file, point);
    const seen = await page.evaluate(() => window.__lastDrop);
    expect(seen).not.toBeNull();
    expect(seen?.files).toBe(1);
    expect(seen?.prevented).toBe(true);
    await page.waitForTimeout(300);
    expect(page.url()).toBe(before);
    await expect(page.locator("body")).toBeVisible();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the same drag is delivered but not cancelled on a page without the guard", async ({
  page,
}) => {
  // The control: if this ever reports prevented=true, the test above stopped
  // discriminating and its green result would mean nothing.
  await page.setContent("<main><p>plain page, no drop guard</p></main>");
  await acceptDrags(page);
  await watchDrops(page);

  const { file, dir } = pngFile();
  try {
    await dragFileOnto(page, file, { x: 40, y: 40 });
    const seen = await page.evaluate(() => window.__lastDrop);
    expect(seen).not.toBeNull();
    expect(seen?.files).toBe(1);
    expect(seen?.prevented).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
