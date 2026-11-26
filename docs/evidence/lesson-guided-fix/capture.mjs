#!/usr/bin/env node
/**
 * Captures the Guided lesson face at 1440/1024/390 for the before/after set.
 *
 * Every `/api/v1/**` request is fulfilled in the browser from the fixture below,
 * so this never signs in and never writes to an API or a database. The page HTML
 * itself is served by the `next dev` named on the command line.
 *
 *   node docs/evidence/lesson-guided-fix/capture.mjs before http://127.0.0.1:3313
 *   node docs/evidence/lesson-guided-fix/capture.mjs after  http://127.0.0.1:3313
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, "../../../monolith/application/web");
const requireFromWeb = createRequire(path.join(WEB, "package.json"));
const { chromium } = requireFromWeb("playwright");

const ENROLLMENT = "e1";
const LESSON = "l1";
export const ROUTE = `/learn/courses/${ENROLLMENT}/lessons/${LESSON}`;

const session = {
  user: { id: "u1", email: "learner@example.test", display_name: "Learner" },
  tenant: { id: "t1", name: "Study", kind: "personal" },
  memberships: [{ tenant_id: "t1", name: "Study", role: "learner" }],
  csrf_token: "fixture-csrf",
  permissions: [],
};

const uiContext = {
  schema_version: 1,
  as_of: "2026-11-25T00:00:00Z",
  etag: '"fixture"',
  ttl_seconds: 60,
  actor: { user_id: "u1", display_name: "Learner", email_verified: true, is_operator: false },
  tenant: { id: "t1", kind: "personal", name: "Study", role: "learner" },
  memberships: [{ tenant_id: "t1", name: "Study", kind: "personal", role: "learner" }],
  capabilities: {
    learn: true,
    create: true,
    publish: true,
    discover: true,
    operate: false,
    agent: { available: false, reason: null, states: [] },
    organization: { library: false, assignments: false, report: false, manage: false },
    catalog: { preview: true, review: "none", report: false },
    commerce_available: false,
  },
  modes: [
    {
      key: "learn",
      label: "Learn",
      sections: [
        { key: "today", label: "Today", href: "/learn/today", population: "own" },
        { key: "courses", label: "My Courses", href: "/learn/courses", population: "own" },
      ],
    },
  ],
  labels: {},
  unsupported: [],
};

// 24 blocks, close to a real lesson: headings, prose, callouts, media, questions.
const blocks = [
  { id: "b01", type: "heading", schemaVersion: 1, data: { text: "Probe heading", level: 2 } },
  {
    id: "b02",
    type: "callout",
    schemaVersion: 1,
    data: {
      title: "Kick-off",
      markdown: "The repo is open and src/index.tsx is missing. Start from the app folder.",
      variant: "info",
    },
  },
  {
    id: "b03",
    type: "rich_text",
    schemaVersion: 1,
    data: {
      markdown:
        "create-next-app vs create-react-app: scaffolding, TypeScript setup, and why Next.js owns the app directory.",
    },
  },
  {
    id: "b04",
    type: "rich_text",
    schemaVersion: 1,
    data: {
      markdown:
        "React gives you components and state. Next.js adds routing, rendering, and a server boundary on top of them.",
    },
  },
  { id: "b05", type: "heading", schemaVersion: 1, data: { text: "What you gain and what you give up", level: 2 } },
  {
    id: "b06",
    type: "rich_text",
    schemaVersion: 1,
    data: {
      markdown:
        "You gain file-based routes and server components. You give up some freedom in how the app boots.",
    },
  },
  {
    id: "b07",
    type: "quote",
    schemaVersion: 1,
    data: {
      markdown: "Next.js removes the wiring, not the understanding.",
      attribution: "A colleague's review note",
    },
  },
  { id: "b08", type: "divider", schemaVersion: 1, data: {} },
  {
    id: "b09",
    type: "code",
    schemaVersion: 1,
    data: {
      code: 'import Link from "next/link";\n\nexport function Nav() {\n  return <Link href="/">Home</Link>;\n}',
      language: "tsx",
      caption: "A route link",
    },
  },
  {
    id: "b10",
    type: "image",
    schemaVersion: 1,
    data: {
      asset_id: null,
      alt: "Next.js project folder structure",
      caption: "app/ holds the routes; components/ holds the pieces.",
    },
  },
  { id: "b11", type: "file_embed", schemaVersion: 1, data: { asset_id: null, title: "Next.js starter checklist.pdf" } },
  { id: "b12", type: "video", schemaVersion: 1, data: { title: "Why file-based routing clicks" } },
  {
    id: "b13",
    type: "diagram",
    schemaVersion: 1,
    data: { source: "graph TD; Browser-->Server", format: "mermaid", alt: "Request flow" },
  },
  { id: "b14", type: "heading", schemaVersion: 1, data: { text: "Reading a project folder", level: 2 } },
  {
    id: "b15",
    type: "rich_text",
    schemaVersion: 1,
    data: {
      markdown:
        "Open app/page.tsx first. The file's path is the URL, and its default export is the page.",
    },
  },
  {
    id: "b16",
    type: "callout",
    schemaVersion: 1,
    data: {
      markdown:
        "Watch the boundary between server and client code. A component without the directive runs on the server.",
      variant: "warning",
    },
  },
  {
    id: "b17",
    type: "reflection",
    schemaVersion: 1,
    data: { prompt: "Which folder surprised you most, and why?" },
  },
  {
    id: "b18",
    type: "quiz.single_choice",
    schemaVersion: 1,
    data: {
      prompt: "Where does app/page.tsx route to?",
      options: [
        { id: "a", text: "/app" },
        { id: "b", text: "/" },
      ],
    },
  },
  {
    id: "b19",
    type: "quiz.true_false",
    schemaVersion: 1,
    data: { prompt: "Every component needs the 'use client' directive." },
  },
  { id: "b20", type: "flashcards", schemaVersion: 1, data: { cards: [{ id: "c1", front: "Layout", back: "Shared frame" }] } },
  { id: "b21", type: "heading", schemaVersion: 1, data: { text: "Practice", level: 2 } },
  {
    id: "b22",
    type: "quiz.fill_blank",
    schemaVersion: 1,
    data: { prompt: "The file that becomes the root route is app/____.tsx." },
  },
  {
    id: "b23",
    type: "quiz.multiple_choice",
    schemaVersion: 1,
    data: {
      prompt: "Which of these does Next.js add to React?",
      options: [
        { id: "a", text: "File-based routing" },
        { id: "b", text: "Server rendering" },
        { id: "c", text: "A component model" },
      ],
      scoring: "all_or_nothing",
    },
  },
  { id: "b24", type: "image", schemaVersion: 1, data: { asset_id: null, alt: "" } },
];

const lessonTitle = "Reading a Next.js project folder after years of src/ and index.tsx";
const modules = [
  {
    id: "m1",
    title: "Next.js, from React",
    position: 1,
    lessons: [
      { id: "l0", title: "React in one sitting", position: 1, blocks: [] },
      { id: LESSON, title: lessonTitle, position: 2, blocks },
      { id: "l2", title: "Server and client components", position: 3, blocks: [] },
    ],
  },
  {
    id: "m2",
    title: "Shipping the app",
    position: 2,
    lessons: [{ id: "l3", title: "Deploying a Next.js app", position: 1, blocks: [] }],
  },
];

const release = {
  id: "rel1",
  course_id: "c1",
  title: "Next.js for Create React App Developers",
  description: "",
  release_number: 1,
  content_hash: "fixture",
  published_at: "2026-11-01T00:00:00Z",
  modules,
};

// Matches the owner's screenshot: a fresh lesson at 0/24 with a pending first block.
const completed = [];

const reader = {
  enrollment_id: ENROLLMENT,
  release_id: "rel1",
  lesson: { id: LESSON, title: lessonTitle, position: 2, blocks },
  asset_refs: [],
  progress: { completed_block_ids: completed, resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

const note = blockId => ({
  enrollment_id: ENROLLMENT,
  block_id: blockId,
  text: "",
  reflection: "",
  bookmarked: false,
  updated_at: null,
});

export function answer(pathname, search, notes = {}) {
  if (pathname === "/api/v1/auth/session") return session;
  if (pathname === "/api/v1/ui/context") return uiContext;
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}`) {
    return {
      id: ENROLLMENT,
      release_id: "rel1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: LESSON,
      completed_lesson_ids: [],
      progress_percent: 29,
    };
  }
  if (pathname === "/api/v1/releases/rel1") return release;
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/lessons/${LESSON}`) return reader;
  if (pathname === `/api/v1/enrollments/${ENROLLMENT}/attempts`) return { items: [], next_cursor: null };
  const noteMatch = pathname.match(new RegExp(`^/api/v1/enrollments/${ENROLLMENT}/notes/(.+)$`));
  if (noteMatch) {
    const blockId = decodeURIComponent(noteMatch[1]);
    return { ...note(blockId), text: notes[blockId] ?? "" };
  }
  if (pathname === "/api/v1/agent/status") return { available: true, reason: null, model: "fixture" };
  if (pathname === "/api/v1/lesson-settings") return { view: "tutor", lead: "kick_off_each_lesson" };
  if (pathname === `/api/v1/agent/lesson-threads/${ENROLLMENT}/${LESSON}`) {
    return { conversation_id: "thread-1", turns: [] };
  }
  if (pathname.startsWith("/api/v1/market/search")) return { items: [], next_cursor: null };
  if (search) return {};
  return {};
}

export const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];

export async function shot(page, name) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(HERE, name), animations: "disabled" });
  console.log(`  ${name}`);
}

async function main() {
  const [set = "after", base = "http://127.0.0.1:3313"] = process.argv.slice(2);
  if (!["before", "after"].includes(set)) {
    throw new Error(`set must be "before" or "after", got ${set}`);
  }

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
        const body = JSON.stringify(answer(url.pathname, url.search));
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { ETag: '"fixture"', "Cache-Control": "no-store" },
          body,
        });
      });

      // The dev server keeps an HMR socket open, so "networkidle" never fires; a
      // cold route compile on a loaded machine can take minutes.
      await page.goto(`${base}${ROUTE}?mode=tutor`, {
        waitUntil: "domcontentloaded",
        timeout: 600_000,
      });
      await page.getByRole("log", { name: "Tutor conversation" }).waitFor({ timeout: 60_000 });
      // Hide the dev overlay badge so it cannot cover a control in the capture.
      await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
      // The thread opens at the resume block; show the lesson from its opener.
      await page.getByRole("log", { name: "Tutor conversation" }).evaluate(node => {
        node.scrollTop = 0;
      });

      async function expandGroups(scope) {
        const collapsed = scope.locator('button[aria-expanded="false"]');
        // Re-resolve each time: opening a group re-renders the list.
        while ((await collapsed.count()) > 0) await collapsed.first().click();
      }

      console.log(`${set} ${width}x${viewport.height}`);
      await shot(page, `${set}-guided-${width}.png`);
      await page.locator("header").first().screenshot({
        path: path.join(HERE, `${set}-header-${width}.png`),
        animations: "disabled",
      });
      console.log(`  ${set}-header-${width}.png`);

      // The outline map: open/expanded. Wide layouts own a column; a phone opens
      // the context sheet from the header trigger.
      if (width < 1024) {
        await page.getByRole("button", { name: /Lesson context/ }).click();
        const sheet = page.getByRole("dialog", { name: "Lesson context" });
        await sheet.waitFor();
        await shot(page, `${set}-outline-open-${width}.png`);
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });
        await shot(page, `${set}-outline-closed-${width}.png`);
      } else {
        const map = page.getByRole("complementary", { name: /Lesson map/ });
        if ((await map.count()) > 0) await expandGroups(map);
        await shot(page, `${set}-outline-open-${width}.png`);
        const collapse = page.getByRole("button", { name: /Hide lesson map|Hide lesson outline/ });
        if ((await collapse.count()) > 0) {
          await collapse.first().click();
          await shot(page, `${set}-outline-closed-${width}.png`);
        } else {
          // Before the fix the rail had no collapse control; say so in the file name.
          await shot(page, `${set}-outline-closed-${width}.png`);
        }
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
