import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearGeneratedRouteTypes } from "../scripts/next-type-includes.mjs";

let root: string;

function plant(relative: string): string {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "export {};\n", "utf8");
  return file;
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "route-types-cache-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("generated route types", () => {
  it("removes a stale link.d.ts left by an earlier typedRoutes run", () => {
    const stale = plant(".next/types/link.d.ts");
    clearGeneratedRouteTypes(root);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(path.join(root, ".next", "types"))).toBe(false);
  });

  it("leaves the rest of .next alone", () => {
    const keep = plant(".next/cache/keep.txt");
    plant(".next/types/routes.d.ts");
    clearGeneratedRouteTypes(root);
    expect(existsSync(keep)).toBe(true);
  });

  it("does nothing when .next/types does not exist yet", () => {
    expect(() => clearGeneratedRouteTypes(root)).not.toThrow();
  });

  it("typecheck clears the generated types before typegen writes them", () => {
    const source = readFileSync(path.resolve(process.cwd(), "scripts/typecheck.mjs"), "utf8");
    const clear = source.indexOf("clearGeneratedRouteTypes(webRoot)");
    const typegen = source.indexOf('[nextBin, "typegen", webRoot]');
    expect(clear).toBeGreaterThan(-1);
    expect(typegen).toBeGreaterThan(clear);
  });

  it("build clears the generated types before next build writes them", () => {
    const source = readFileSync(path.resolve(process.cwd(), "scripts/build.mjs"), "utf8");
    const clear = source.indexOf("clearGeneratedRouteTypes(webRoot)");
    const build = source.indexOf("result = spawnSync(");
    expect(clear).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(clear);
  });
});
