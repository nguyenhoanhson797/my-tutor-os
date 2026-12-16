import { render, screen, waitFor } from "@testing-library/react";
import { Button } from "antd";
import { describe, expect, it } from "vitest";
import { AntdProvider } from "@/shared/antd/AntdProvider";
import { ROLES, THEMES } from "@/shared/design/generated/tokens";

function injectedStyles(): string {
  return Array.from(document.querySelectorAll("style"))
    .map((node) => node.textContent ?? "")
    .join("\n")
    .toLowerCase();
}

describe("AntdProvider", () => {
  it("renders an antd Button with the default theme's primary colour", async () => {
    render(
      <AntdProvider>
        <Button type="primary">Start</Button>
      </AntdProvider>,
    );

    expect(await screen.findByRole("button", { name: "Start" })).toBeTruthy();
    // The default theme is pop, so ROLES is pop's light set and antd receives its brand.
    expect(ROLES.brand).toBe(THEMES.pop.roles.brand);
    await waitFor(() => expect(injectedStyles()).toContain(ROLES.brand.toLowerCase()));
  });

  it("emits antd styles inside a CSS layer so Tailwind utilities win", async () => {
    render(
      <AntdProvider>
        <Button type="primary" className="text-white">
          Start
        </Button>
      </AntdProvider>,
    );

    await screen.findByRole("button", { name: "Start" });
    await waitFor(() => expect(injectedStyles()).toMatch(/@layer\s+antd\b/));
  });
});
