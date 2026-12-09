import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { initI18n } from "@/i18n/init";
import { OverlayPanel } from "@/shared/ui/OverlayPanel";

/**
 * The two additions the drawer made to `OverlayPanel` (memo §1): a `wide` size for
 * the two-pane drawer and a caller-owned header, plus the `onEscape` override the
 * drawer uses to close its detail before the panel. Every other caller's shape —
 * title bar, `aria-labelledby`, Escape closes — must stay exactly as it was.
 */

beforeAll(() => initI18n("en"));

describe("OverlayPanel", () => {
  it("keeps the built-in title bar and labels the dialog by it", () => {
    render(
      <OverlayPanel open title="Companion" onClose={vi.fn()}>
        <p>body</p>
      </OverlayPanel>,
    );
    const dialog = screen.getByRole("dialog", { name: "Companion" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-label")).toBeNull();
  });

  it("a caller-owned header names the dialog by aria-label and renders no second title bar", () => {
    render(
      <OverlayPanel open header={<h2>My header</h2>} aria-label="My header" title="ignored" onClose={vi.fn()}>
        <p>body</p>
      </OverlayPanel>,
    );
    const dialog = screen.getByRole("dialog", { name: "My header" });
    expect(dialog.getAttribute("aria-label")).toBe("My header");
    expect(dialog.getAttribute("aria-labelledby")).toBeNull();
    expect(screen.getAllByRole("heading", { name: "My header" })).toHaveLength(1);
  });

  it("the wide size widens the right panel to the drawer token", () => {
    render(
      <OverlayPanel open placement="right" size="wide" title="Wide" onClose={vi.fn()}>
        <p>body</p>
      </OverlayPanel>,
    );
    const dialog = screen.getByRole("dialog", { name: "Wide" });
    expect(dialog.className).toContain("w-activity-drawer");
  });

  it("Escape closes through onClose by default, and through onEscape when one is given", () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <OverlayPanel open title="Default" onClose={onClose}>
        <p>body</p>
      </OverlayPanel>,
    );
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const again = vi.fn();
    const onEscape = vi.fn();
    render(
      <OverlayPanel open title="Override" onClose={again} onEscape={onEscape}>
        <p>body</p>
      </OverlayPanel>,
    );
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(again).not.toHaveBeenCalled();
  });
});
