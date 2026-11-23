import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = path.resolve(process.cwd(), "app");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

// Every product route group mounts its own AntdProvider; the root layout never does.
// Settings and admin are product surfaces with antd controls of their own.
const routeGroups = ["(platform)", "(product)", "(market)", "(create)", "(settings)", "(admin)"];

describe("antd mounting", () => {
  it("mounts AntdProvider in every product route group, not the root layout", () => {
    const rootLayout = readFileSync(path.join(appRoot, "layout.tsx"), "utf8");

    expect(rootLayout).not.toMatch(/antd|AntdProvider/);
    for (const group of routeGroups) {
      const productLayout = readFileSync(path.join(appRoot, group, "layout.tsx"), "utf8");
      expect(productLayout, `${group} layout`).toContain("AntdProvider");
    }
  });

  it("keeps antd out of every route outside the product route groups", () => {
    const productDirs = routeGroups.map((group) => path.join(appRoot, group) + path.sep);
    const outside = filesUnder(appRoot).filter(
      (file) => !productDirs.some((dir) => file.startsWith(dir)),
    );
    expect(outside.length).toBeGreaterThan(0);
    for (const file of outside) {
      const source = readFileSync(file, "utf8");
      expect(source, `${path.relative(appRoot, file)} imports antd`).not.toMatch(
        /from ["'](antd|@ant-design\/[^"']+)(\/[^"']*)?["']|import\(\s*["'](antd|@ant-design\/[^"']+)(\/[^"']*)?["']\s*\)|@\/shared\/antd/,
      );
    }
  });
});
