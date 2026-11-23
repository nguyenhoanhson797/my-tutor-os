import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "@/shared/ui/Button";
import { Button as BridgeButton } from "@/shared/ui/antd-button";

afterEach(() => cleanup());

describe("kit Button variant classes", () => {
  it("a secondary button keeps the shared fill, control shadow and focus ring", () => {
    render(<Button variant="secondary">View course</Button>);
    const button = screen.getByRole("button", { name: "View course" });
    expect(button).toHaveClass(
      "mt-btn",
      "bg-card",
      "hover:bg-secondary",
      "shadow-control",
      "focus-visible:ring-2",
    );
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

  it("a link variant is inline-height and uses the brand text role", () => {
    render(<Button variant="link">Retry</Button>);
    const button = screen.getByRole("button", { name: "Retry" });
    expect(button).toHaveClass("h-auto", "text-brand-text");
    expect(button).not.toHaveClass("h-control");
  });

  it("a quiet destructive button stays neutral at rest", () => {
    render(<Button variant="danger-soft">Remove</Button>);
    const button = screen.getByRole("button", { name: "Remove" });
    expect(button).toHaveClass("mt-btn", "bg-card", "hover:bg-destructive-surface");
  });

  it("a destructive text action stays transparent", () => {
    render(<Button type="text" danger>Delete</Button>);
    const button = screen.getByRole("button", { name: "Delete" });
    expect(button).toHaveClass("mt-btn", "bg-transparent", "text-destructive", "shadow-none");
  });

  it("keeps the product default primary and lets a variant opt out", () => {
    render(
      <>
        <Button>Primary</Button>
        <Button type="button">Quiet</Button>
        <Button type="button" variant="secondary">Variant</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Primary" })).toHaveClass("bg-primary", "hover:bg-brand-hover");
    expect(screen.getByRole("button", { name: "Quiet" })).toHaveClass("bg-card", "hover:bg-secondary");
    expect(screen.getByRole("button", { name: "Variant" })).toHaveClass("bg-card", "hover:bg-secondary");
  });

  it("renders a native button, not a vendor-styled one", () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(button).not.toHaveClass("ant-btn");
  });

  it("renders a native anchor with the same classes for href", () => {
    render(<Button href="/learn/today">Open today</Button>);
    const link = screen.getByRole("link", { name: "Open today" });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "/learn/today");
    expect(link).toHaveClass("mt-btn", "bg-primary");
  });

  it("a disabled link keeps its label but drops the destination", () => {
    render(<Button href="/learn/today" disabled>Open today</Button>);
    const link = screen.getByRole("link", { name: "Open today" });
    expect(link).not.toHaveAttribute("href");
    expect(link).toHaveAttribute("aria-disabled", "true");
  });

  it("loading disables the control and marks it busy", () => {
    render(<Button loading>Publishing</Button>);
    const button = screen.getByRole("button", { name: "Publishing" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("a submit type reaches the native form as a primary action", () => {
    render(<Button type="submit">Create</Button>);
    const button = screen.getByRole("button", { name: "Create" });
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toHaveClass("bg-primary");
  });

  it("maps every antd Button type onto the same kit recipe", () => {
    render(
      <>
        <BridgeButton type="primary">Bridge primary</BridgeButton>
        <BridgeButton>Bridge default</BridgeButton>
        <BridgeButton type="text">Bridge text</BridgeButton>
        <BridgeButton type="text" danger>Bridge danger text</BridgeButton>
        <BridgeButton type="link">Bridge link</BridgeButton>
      </>,
    );
    expect(screen.getByRole("button", { name: "Bridge primary" })).toHaveClass(
      "mt-btn",
      "bg-primary",
      "hover:bg-brand-hover",
    );
    expect(screen.getByRole("button", { name: "Bridge default" })).toHaveClass(
      "mt-btn",
      "bg-card",
      "hover:bg-secondary",
    );
    expect(screen.getByRole("button", { name: "Bridge text" })).toHaveClass("mt-btn", "shadow-none");
    expect(screen.getByRole("button", { name: "Bridge danger text" })).toHaveClass(
      "mt-btn",
      "bg-transparent",
      "text-destructive",
    );
    expect(screen.getByRole("button", { name: "Bridge link" })).toHaveClass("mt-btn", "h-auto", "text-brand-text");
  });
});
