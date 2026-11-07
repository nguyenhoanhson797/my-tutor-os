import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ALLOW_RAW_MARKER, RAW_DESIGN_CLASS_PATTERNS } from "@/eslint/raw-design-classes.mjs";

// Run from the web root (vitest and the node lane both do).
const webRoot = process.cwd();

// Folders migrated to theme-owned classes. Tasks 10-11 append their folders here.
// Batch A (Task 9): learner surfaces.
const SCAN_FOLDERS = [
  "features/app-shell",
  "features/learner-home",
  "features/my-courses",
  "features/learning-path",
  "features/player",
  "features/tutor",
];
// Scanned as raw text, comments included. Only these extensions carry design classes or colours.
const EXTENSIONS = new Set([".ts", ".tsx", ".css"]);

function sourceFiles(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!EXTENSIONS.has(path.extname(entry.name))) continue;
      // Test files are exempt (the scan targets product code only).
      if (/\.(test|spec)\./.test(entry.name)) continue;
      out.push(full);
    }
  };
  walk(path.join(webRoot, folder));
  return out;
}

type Hit = { at: string; text: string };

function scan(): { hits: Hit[]; allowed: Hit[] } {
  const hits: Hit[] = [];
  const allowed: Hit[] = [];
  for (const folder of SCAN_FOLDERS) {
    for (const file of sourceFiles(folder)) {
      const relative = path.relative(webRoot, file).split(path.sep).join("/");
      fs.readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (!RAW_DESIGN_CLASS_PATTERNS.some(pattern => pattern.test(line))) return;
          const hit = { at: `${relative}:${index + 1}`, text: line.trim() };
          if (line.includes(ALLOW_RAW_MARKER)) allowed.push(hit);
          else hits.push(hit);
        });
    }
  }
  return { hits, allowed };
}

describe("feature code uses theme-owned radius, shadow and colour classes", () => {
  const { hits, allowed } = scan();

  it("has no raw radius, shadow, palette, white/black or hex/rgb values outside the escape hatch", () => {
    const report = hits.map(hit => `${hit.at}  ${hit.text}`).join("\n");
    expect(hits, `raw design values in feature code:\n${report}`).toEqual([]);
  });

  it("gives every escape-hatch use a one-line reason", () => {
    for (const hit of allowed) {
      const reason = hit.text.split(ALLOW_RAW_MARKER)[1]?.trim() ?? "";
      expect(reason.length, `${hit.at} needs a reason after ${ALLOW_RAW_MARKER}`).toBeGreaterThan(0);
    }
  });
});
