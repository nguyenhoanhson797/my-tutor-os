import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = process.cwd();
const appRoot = path.resolve(webRoot, "app");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const everydayGroups = ["(platform)", "(product)", "(market)", "(create)", "(settings)"];
const shellLayouts = [...everydayGroups, "(admin)"];

/** Real antd runtime or the real AntdProvider; the compat bridge never matches. */
const REAL_ANTD_IMPORT =
  /(?:from\s+|import\s*\(\s*)["'](?:antd|@ant-design\/[^"']+|@\/shared\/antd(?:\/[^"']*)?)["']/;
const REAL_ANTD_RUNTIME =
  /(?:from\s+|import\s*\(\s*)["'](?:antd|@ant-design\/[^"']+)["']/;

describe("antd mounting", () => {
  it("mounts AntdProvider only in the admin group, never the root layout", () => {
    const rootLayout = readFileSync(path.join(appRoot, "layout.tsx"), "utf8");
    expect(rootLayout).not.toMatch(/antd|AntdProvider/);

    for (const group of shellLayouts) {
      const layout = readFileSync(path.join(appRoot, group, "layout.tsx"), "utf8");
      if (group === "(admin)") {
        expect(layout, "(admin) layout").toContain("AntdProvider");
      } else {
        expect(layout, `${group} layout`).not.toContain("AntdProvider");
      }
    }
  });

  it("keeps the public layout bare: no shell, session provider, gate or antd", () => {
    const layout = stripComments(
      readFileSync(path.join(appRoot, "(public)", "layout.tsx"), "utf8"),
    );
    expect(layout).not.toContain("ProductAppShell");
    expect(layout).not.toContain("DiscoverShell");
    expect(layout).not.toContain("SessionProvider");
    expect(layout).not.toContain("AntdProvider");
    expect(layout).not.toMatch(/from ["']antd["']/);
    expect(layout).toContain('id="platform-main"');
  });

  it("keeps real antd imports inside the admin group, shared/antd and the type-only generated themes", () => {
    const allowedPrefixes = [
      path.join(appRoot, "(admin)") + path.sep,
      path.join(webRoot, "shared", "antd") + path.sep,
    ];
    const allowedFiles = new Set([
      // Type-only: `import type { ThemeConfig } from "antd"` is erased at build time.
      path.join(webRoot, "shared", "design", "generated", "antd-themes.ts"),
    ]);
    const scanRoots = ["app", "features", "shared", "context"].map((dir) =>
      path.join(webRoot, dir),
    );
    const files = scanRoots.flatMap(filesUnder).filter((file) =>
      /\.(ts|tsx)$/.test(file) && !file.endsWith(".d.ts"),
    );
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      if (allowedFiles.has(file) || allowedPrefixes.some((prefix) => file.startsWith(prefix))) {
        continue;
      }
      const source = stripComments(readFileSync(file, "utf8"));
      expect(source, `${path.relative(webRoot, file)} imports real antd`).not.toMatch(
        REAL_ANTD_IMPORT,
      );
    }

    // The generated antd theme file stays type-only so importing tokens never pulls antd.
    const generated = readFileSync(allowedFiles.values().next().value!, "utf8");
    expect(generated).toMatch(/import type \{ ThemeConfig \} from "antd";/);
    const generatedRuntime = generated.replace(/import\s+type\s+[^;]+;/g, "");
    expect(generatedRuntime).not.toMatch(REAL_ANTD_RUNTIME);
  });

  it("keeps the compat bridge antd-free", () => {
    const compatDir = path.join(webRoot, "shared", "ui", "antd-compat");
    const compatFiles = filesUnder(compatDir);
    expect(compatFiles.length).toBeGreaterThan(0);
    for (const file of compatFiles) {
      const source = stripComments(readFileSync(file, "utf8"));
      expect(source, `${path.relative(webRoot, file)} imports antd`).not.toMatch(REAL_ANTD_IMPORT);
    }
    const compatModules = compatFiles
      .map((file) => stripComments(readFileSync(file, "utf8")))
      .join("\n");
    expect(compatModules).not.toContain("@/shared/ui/antd");
    expect(compatModules).not.toContain("--ant-");
  });

  it("keeps the agent-chat compat surface antd-free", () => {
    const xSource = stripComments(
      readFileSync(path.join(webRoot, "shared", "ui", "x.tsx"), "utf8"),
    );
    expect(xSource).not.toMatch(REAL_ANTD_IMPORT);
    expect(xSource).not.toContain("@/shared/ui/antd");
  });
});
