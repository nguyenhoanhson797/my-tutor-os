import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "@/shared/ui/Button";

afterEach(() => cleanup());

describe("kit Button variant classes", () => {
  it("a secondary button keeps its fill class, the control shadow and the shared focus ring", () => {
    render(<Button variant="secondary">View course</Button>);
    const button = screen.getByRole("button", { name: "View course" });
    expect(button).toHaveClass("mt-btn-secondary", "shadow-control", "focus-visible:ring-2");
  });

  // The failure this pins: a disabled kit button keeping its lift because the utility beat antd's disabled style.
  it("a kit button drops its resting shadow while disabled", () => {
    render(<Button variant="secondary">Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toHaveClass("disabled:shadow-none");
  });

  it("a ghost button has no resting shadow and keeps its own radius", () => {
    render(<Button variant="ghost">Dismiss</Button>);
    const button = screen.getByRole("button", { name: "Dismiss" });
    expect(button).toHaveClass("rounded-control");
    expect(button).not.toHaveClass("shadow-control");
  });
});
