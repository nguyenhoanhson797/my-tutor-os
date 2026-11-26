#!/usr/bin/env node
/**
 * Captures the Discover course grid at 1440 and 390 for the token-track fix.
 *
 * Every `/api/v1/**` request is fulfilled in the browser from the fixture below,
 * so this never signs in and never writes to an API or a database. The page HTML
 * itself is served by the `next dev` named on the command line.
 *
 *   node docs/evidence/coursegrid-tokens/capture.mjs http://127.0.0.1:3317
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "../../../monolith/application/web");
const requireFromWeb = createRequire(path.join(WEB, "package.json"));
const { chromium } = requireFromWeb("playwright");

const [base = "http://127.0.0.1:3317", set = "after"] = process.argv.slice(2);
if (!["before", "after"].includes(set)) {
  throw new Error(`set must be "before" or "after", got ${set}`);
}

const session = {
  user: null,
  tenant: null,
  memberships: [],
  csrf_token: "pre-session",
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-11-26T00:00:00Z",
  etag: '"fixture"',
  ttl_seconds: 60,
  actor: { user_id: null, display_name: "", email_verified: false, is_operator: false },
  tenant: null,
  memberships: [],
  capabilities: {
    learn: false,
    create: false,
    publish: false,
    discover: true,
    operate: false,
    agent: { available: false, reason: null, states: [] },
    organization: { library: false, assignments: false, report: false, manage: false },
    catalog: { preview: true, review: "none", report: false },
    commerce_available: false,
  },
  modes: [],
  labels: {},
  unsupported: [],
};

const descriptions = {
  "Linear Algebra":
    "Vectors, matrices and linear maps from first principles, with worked proofs and weekly problem sets that build steadily from row reduction to eigenvalues.",
  "Probability for Beginners":
    "Sample spaces, conditional probability and Bayes' rule, told through dice, cards and real experiments before any formula appears on the page.",
  "Writing Better Documentation":
    "A short practical course on docs that people actually read: structure, task framing, examples, screenshots and the review loop that keeps them current.",
  "Intro to Data Visualisation":
    "Choosing the right chart, cutting decoration, and making a dashboard that answers a question in one glance instead of decorating a wall.",
  "Deep Work for Students":
    "Attention, planning and recovery: a working method for long study sessions that survives a phone in the same room.",
  "Statistics You Can Use":
    "Averages, spread, sampling and uncertainty, with a calculator-first approach and a checklist for spotting claims that outrun their evidence.",
};

const courses = Object.entries(descriptions).map(([title, description], index) => ({
  id: `listing-${index + 1}`,
  kind: "course",
  title,
  description,
  category: "mathematics",
  language: "en",
  topic: index % 2 === 0 ? "Mathematics" : "Study skills",
  level: ["beginner", "intermediate", "advanced"][index % 3],
  duration_minutes: 90 + index * 30,
  cover_url: null,
  rating_avg: 4.2 + (index % 4) * 0.2,
  rating_count: 8 + index * 7,
  price: "free",
  module_count: 2 + (index % 3),
  lesson_count: 5 + index,
  assessment_count: 1,
  release_id: `release-${index + 1}`,
  creator: { id: `creator-${index + 1}`, display_name: "Ada Lovelace", avatar_url: null },
  state: "approved",
  commerce_available: false,
}));

function answer(pathname, searchParams) {
  if (pathname === "/api/v1/auth/session") return session;
  if (pathname === "/api/v1/ui/context") return uiContext;
  if (pathname === "/api/v1/enrollments") return { items: [], next_cursor: null };
  if (pathname === "/api/v1/catalog/listings") {
    const newest = searchParams.get("sort") === "newest";
    return { items: newest ? courses.slice(0, 4) : courses, next_cursor: null };
  }
  return {};
}

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const viewport of VIEWPORTS) {
    const width = viewport.width;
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
        body: JSON.stringify(answer(url.pathname, url.searchParams)),
      });
    });

    console.log(`${set} ${width}x${viewport.height}`);
    await page.goto(`${base}/discover`, { waitUntil: "domcontentloaded", timeout: 600_000 });
    const grid = page.getByRole("region", { name: "Courses", exact: true });
    await grid.waitFor({ timeout: 120_000 });
    await page.getByRole("heading", { name: "Linear Algebra" }).first().waitFor({ timeout: 60_000 });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

    const track = await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns);
    const columns = await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length);
    console.log(`  grid-template-columns: ${track} (${columns} column(s))`);

    await page.waitForTimeout(250);
    await page.screenshot({
      path: path.join(HERE, `${set}-${width}.png`),
      animations: "disabled",
    });
    console.log(`  ${set}-${width}.png`);

    await context.close();
  }
} finally {
  await browser.close();
}
