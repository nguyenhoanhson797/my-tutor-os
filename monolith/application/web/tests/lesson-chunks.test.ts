import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// Item 474 PR-C: a lesson route must not carry the Markdown renderer or the
// diagram renderer in its first JS. Both are reached only through the lazy or
// dynamic chunks below; any static import of them here would put them back in
// the lesson's initial script tags.
const web = process.cwd();
const read = (relative: string) => readFileSync(path.join(web, relative), "utf8");

/** The module graph of the lesson route's faces, checked without a bundler. */
const LESSON_MODULES = [
  "features/tutor/LessonExperience.tsx",
  "features/tutor/TutorTranscript.tsx",
  "features/tutor/LessonThread.tsx",
  "features/player/LessonLayout.tsx",
  "features/player/LessonPlayer.tsx",
  "features/player/LessonArticle.tsx",
  "features/player/LessonPractice.tsx",
  "shared/blocks/BlockView.tsx",
];

for (const file of LESSON_MODULES) {
  test(`${file} does not import react-markdown or mermaid statically`, () => {
    const source = read(file);
    assert.doesNotMatch(source, /from\s+["']react-markdown["']/, `${file} static react-markdown`);
    assert.doesNotMatch(source, /from\s+["']mermaid["']/, `${file} static mermaid`);
  });
}

test("react-markdown is imported only by the lazy Markdown chunk", () => {
  const markdown = read("shared/blocks/LearnerMarkdown.tsx");
  assert.match(markdown, /^'use client'$/m);
  assert.match(markdown, /from ['"]react-markdown['"]/);
  // The chunk itself is reached only through a dynamic import, so it is not in
  // the initial JS of any face that draws a block.
  const deferred = read("shared/blocks/DeferredMarkdown.tsx");
  assert.match(deferred, /lazy\(\(\) => import\(["']\.\/LearnerMarkdown["']\)\)/);
  assert.match(deferred, /<Suspense fallback=/);
  assert.doesNotMatch(deferred, /from\s+["']react-markdown["']/);
});

test("Mermaid is not a declared dependency and is only reached through a dynamic import", () => {
  // Mermaid is in package-lock (installed), but package.json does not declare it
  // and no module imports it statically: the only reference is the dynamic
  // import in BlockView's diagram renderer, so a lesson with no diagram never
  // fetches it. If a Mermaid package is ever declared, this test still holds the
  // dynamic-import rule below.
  const pkg = JSON.parse(read("package.json")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  assert.equal(pkg.dependencies["mermaid"], undefined);
  assert.equal(pkg.devDependencies["mermaid"], undefined);
  const blockView = read("shared/blocks/BlockView.tsx");
  assert.match(blockView, /void import\(['"]mermaid['"]\)/);
});

test("the lesson faces are split: Read is dynamic, Guided is in the route chunk", () => {
  const source = read("features/tutor/LessonExperience.tsx");
  // The Read face (the whole player graph, including LessonArticle) is loaded
  // on demand, so the Guided default never downloads it.
  assert.match(source, /dynamic\(\s*\(\)\s*=>\s*import\(["']@\/features\/player\/LessonPlayer["']\)/);
  assert.match(source, /ssr: false/);
  // The session store stays above both faces and is imported statically.
  assert.match(source, /import \{ LessonSessionProvider, useLesson \} from "@\/features\/player\/useLessonSession"/);
  assert.match(source, /LessonSessionProvider enrollmentId=\{enrollmentId\}/);
});

test("the learner settings never gate the first paint", () => {
  const source = read("features/tutor/LessonExperience.tsx");
  // The painted face is the explicit choice, else the saved view once known,
  // else the Guided default. There is no loading branch and no null face: a
  // pending read cannot hold the first paint.
  assert.match(source, /const savedView = settings\.status === "loading" \? null : settings\.view;/);
  assert.match(source, /const mode: LessonMode = chosen \?\? savedView \?\? DEFAULT_VIEW;/);
  assert.doesNotMatch(source, /mode === null/);
  assert.doesNotMatch(source, /Loading….*lesson-settings/);
  // Only an explicit choice is carried on outline links; a saved view is not.
  assert.match(source, /const linkMode = chosen \?\? undefined;/);
});
