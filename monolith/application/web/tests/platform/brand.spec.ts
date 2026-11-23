import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The MVP product name is MyTutorOS. The mockup placeholder (LumaLearn) and the
// upstream name (DeepTutor) must not appear in product UI text. Code identifiers
// such as MYTUTOROS_PRODUCT_ONLY are allowed.

const webRoot = process.cwd();
const PRODUCT_DIRS = [path.join(webRoot, "app", "(platform)"), path.join(webRoot, "features", "platform")];
const FORBIDDEN = /LumaLearn|DeepTutor/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function userVisibleHits(file: string): string[] {
  const hits: string[] = [];
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      const code = line.trim();
      if (code.startsWith("//") || code.startsWith("/*") || code.startsWith("*")) return;
      if (FORBIDDEN.test(line)) hits.push(`${path.relative(webRoot, file)}:${index + 1}: ${code}`);
    });
  return hits;
}

describe("MyTutorOS brand", () => {
  it("does not show the placeholder or upstream name in product UI source", () => {
    const hits = PRODUCT_DIRS.flatMap(dir =>
      walk(dir).filter(file => /\.(tsx|ts)$/.test(file) && !/\.spec\.tsx?$/.test(file)).flatMap(userVisibleHits),
    );
    expect(hits).toEqual([]);
  });

  it("sets the document title to MyTutorOS for product pages", () => {
    const root = readFileSync(path.join(webRoot, "app", "layout.tsx"), "utf8");
    expect(root).toMatch(/title:\s*"MyTutorOS"/);
    expect(root).not.toMatch(/title:\s*"DeepTutor"/);
  });
});
