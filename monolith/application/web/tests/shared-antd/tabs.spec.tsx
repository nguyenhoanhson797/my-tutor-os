import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Tabs } from "@/shared/ui/antd-compat/widgets";

afterEach(() => cleanup());

const items = [
  { key: "one", label: "One", children: <p>Panel one</p> },
  { key: "two", label: "Two", children: <p>Panel two</p> },
];

describe("compat Tabs", () => {
  it("mounts only the active pane until another pane is visited", () => {
    render(<Tabs items={items} />);

    expect(screen.getByText("Panel one")).toBeInTheDocument();
    expect(screen.queryByText("Panel two")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Two" }));
    expect(screen.getByText("Panel two")).toBeInTheDocument();
    expect(screen.getByText("Panel one").closest('[role="tabpanel"]')).toHaveAttribute("hidden");

    fireEvent.click(screen.getByRole("tab", { name: "One" }));
    expect(screen.getByText("Panel one").closest('[role="tabpanel"]')).not.toHaveAttribute("hidden");
    expect(screen.getByText("Panel two").closest('[role="tabpanel"]')).toHaveAttribute("hidden");
  });

  it("drops hidden panes when destroyOnHidden is set", () => {
    render(<Tabs items={items} destroyOnHidden />);

    fireEvent.click(screen.getByRole("tab", { name: "Two" }));
    expect(screen.getByText("Panel two")).toBeInTheDocument();
    expect(screen.queryByText("Panel one")).toBeNull();
  });
});
