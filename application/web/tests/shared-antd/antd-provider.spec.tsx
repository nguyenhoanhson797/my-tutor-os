import { render, screen } from "@testing-library/react";
import { Button } from "antd";
import { describe, expect, it } from "vitest";
import { AntdProvider } from "@/shared/antd/AntdProvider";
import { ROLES } from "@/shared/design/generated/tokens";

function injectedStyles(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((node) => node.textContent ?? "")
    .join("\n")
    .toLowerCase();
}

describe("AntdProvider", () => {
  it("renders an antd Button with the mytutor primary colour", () => {
    render(
      <AntdProvider>
        <Button type="primary">Start</Button>
      </AntdProvider>,
    );

    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy();
    expect(ROLES.brand).toBe("#7c3aed");
    expect(injectedStyles()).toContain(ROLES.brand.toLowerCase());
  });

  it("emits antd styles inside a CSS layer so Tailwind utilities win", () => {
    render(
      <AntdProvider>
        <Button type="primary" className="text-white">
          Start
        </Button>
      </AntdProvider>,
    );

    expect(injectedStyles()).toMatch(/@layer\s+antd\b/);
  });
});
