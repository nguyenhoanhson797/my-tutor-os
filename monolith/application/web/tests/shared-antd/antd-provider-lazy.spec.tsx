import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AntdProvider } from "@/shared/antd/AntdProvider";

const webRoot = process.cwd();

describe("AntdProvider lazy gate", () => {
  it("renders no children until the lazy antd runtime has resolved", async () => {
    render(
      <AntdProvider>
        <span>Gated admin child</span>
      </AntdProvider>,
    );

    // First render suspends on React.lazy with a null fallback: anything inside
    // cannot paint before the real antd runtime module is fetched.
    expect(screen.queryByText("Gated admin child")).toBeNull();
    expect(
      await screen.findByText("Gated admin child", undefined, { timeout: 14000 }),
    ).toBeInTheDocument();
  });

  it("loads the runtime through a dynamic import instead of a static antd import", () => {
    const gate = readFileSync(
      path.join(webRoot, "shared", "antd", "AntdProvider.tsx"),
      "utf8",
    );
    expect(gate).toMatch(/\blazy\s*\(/);
    expect(gate).toMatch(/import\(\s*["']\.\/AntdRuntimeProvider["']\s*\)/);
    expect(gate).not.toMatch(/from\s+["']antd["']/);
    expect(gate).not.toMatch(/from\s+["']@ant-design\/nextjs-registry["']/);
    expect(gate).not.toMatch(/from\s+["']@\/shared\/antd\/theme["']/);
    expect(gate).not.toMatch(/import\(\s*["'](?:antd|@ant-design\/nextjs-registry|@\/shared\/antd\/theme)["']\s*\)/);

    const runtime = readFileSync(
      path.join(webRoot, "shared", "antd", "AntdRuntimeProvider.tsx"),
      "utf8",
    );
    expect(runtime).toMatch(/from\s+["']antd["']/);
    expect(runtime).toMatch(/from\s+["']@ant-design\/nextjs-registry["']/);
    expect(runtime).toMatch(/export function AntdRuntimeProvider/);
  });
});
