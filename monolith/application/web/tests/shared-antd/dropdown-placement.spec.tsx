import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  Dropdown,
  MENU_MAX_HEIGHT,
  menuPlacement,
  type DropdownProps,
} from "@/shared/ui/antd-compat/menu";

const phone = { width: 390, height: 844 };
const rect = (left: number, top: number, width = 40, height = 30) => ({
  left,
  right: left + width,
  top,
  bottom: top + height,
});

describe("menuPlacement", () => {
  // Issue 584: a menu opened from a control at the right edge must grow left,
  // not off the screen.
  it("lines a menu near the right edge up with the trigger's right edge", () => {
    expect(menuPlacement(rect(330, 100), phone).align).toBe("right");
    expect(menuPlacement(rect(16, 100), phone).align).toBe("left");
    // An explicit right placement wins wherever the trigger sits.
    expect(menuPlacement(rect(16, 100), phone, true).align).toBe("right");
  });

  it("flips above the trigger when the bottom has no room", () => {
    expect(menuPlacement(rect(16, 760), phone).direction).toBe("up");
    expect(menuPlacement(rect(16, 100), phone).direction).toBe("down");
  });

  it("caps the height to the room on the opening side", () => {
    expect(menuPlacement(rect(16, 100), phone).maxHeight).toBe(MENU_MAX_HEIGHT);
    const short = menuPlacement(rect(16, 100, 40, 30), { width: 390, height: 200 });
    expect(short.maxHeight).toBeLessThan(MENU_MAX_HEIGHT);
    expect(short.maxHeight).toBeGreaterThanOrEqual(120);
  });
});

function open(props: Omit<DropdownProps, "children">) {
  render(
    <Dropdown {...props}>
      <button type="button">Open</button>
    </Dropdown>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
}

describe("Dropdown", () => {
  it("right-aligns near the edge and scrolls a long menu", () => {
    open({
      placement: "bottomRight",
      menu: {
        items: Array.from({ length: 40 }, (_, index) => ({
          key: String(index),
          label: `Item ${index}`,
        })),
      },
    });
    const menu = screen.getByRole("menu");
    const content = menu.closest(".ant-dropdown-content");
    expect(content).toHaveAttribute("data-menu-align", "right");
    expect(content).toHaveAttribute("data-menu-direction", "down");
    expect(menu.style.maxHeight).toBe(`${MENU_MAX_HEIGHT}px`);
    expect(menu.style.overflowY).toBe("auto");
  });

  // A scroll container would clip a submenu that opens beside the menu.
  it("keeps a menu with a submenu at its natural height", () => {
    open({
      menu: {
        items: [{ key: "language", label: "Language", children: [{ key: "en", label: "English" }] }],
      },
    });
    const menu = screen.getByRole("menu");
    expect(menu.getAttribute("style")).toBeNull();
  });
});
