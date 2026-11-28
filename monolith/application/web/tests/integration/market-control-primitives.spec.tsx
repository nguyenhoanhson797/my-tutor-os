import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  Avatar,
  Checkbox,
  CheckboxGroup,
  Drawer,
  NativeSelect,
  RadioGroup,
  SearchInput,
} from "@/shared/ui";

/**
 * The market controls `/discover` uses. They are platform elements on purpose — a native checkbox,
 * radio, select and `dialog` — so these tests pin the behaviour that comes from the element itself,
 * not from a component re-implementing it.
 */
describe("market control primitives", () => {
  describe("Avatar", () => {
    it("renders the first letter of the name when there is no image", () => {
      render(<Avatar name="Ada Lovelace" />);
      expect(screen.getByText("A")).toBeInTheDocument();
    });

    it("renders the image when one is given", () => {
      render(<Avatar name="Ada Lovelace" src="https://example.test/a.png" />);
      const image = document.querySelector("img");
      expect(image).toHaveAttribute("src", "https://example.test/a.png");
    });

    it("falls back to the initial when the image fails to load", () => {
      render(<Avatar name="Ada Lovelace" src="https://example.test/broken.png" />);
      fireEvent.error(document.querySelector("img")!);
      expect(screen.getByText("A")).toBeInTheDocument();
      expect(document.querySelector("img")).toBeNull();
    });

    it("renders the caller's icon when there is no name and no image", () => {
      render(<Avatar icon={<span data-testid="anon" />} />);
      expect(screen.getByTestId("anon")).toBeInTheDocument();
    });
  });

  describe("Checkbox", () => {
    it("toggles with a click and reports the new value", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      render(
        <Checkbox checked={false} onChange={onChange}>
          Mathematics
        </Checkbox>,
      );
      await user.click(screen.getByRole("checkbox", { name: "Mathematics" }));
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("is reachable and togglable from the keyboard", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      render(
        <Checkbox checked={false} onChange={onChange}>
          Mathematics
        </Checkbox>,
      );
      await user.tab();
      expect(screen.getByRole("checkbox", { name: "Mathematics" })).toHaveFocus();
      await user.keyboard(" ");
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it("does not toggle when disabled", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      render(
        <Checkbox checked={false} disabled onChange={onChange}>
          Mathematics
        </Checkbox>,
      );
      await user.click(screen.getByRole("checkbox", { name: "Mathematics" }));
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("CheckboxGroup", () => {
    function Harness() {
      const [value, setValue] = useState<string[]>([]);
      return (
        <>
          <CheckboxGroup
            value={value}
            onChange={setValue}
            options={[
              { value: "maths", label: "Mathematics" },
              { value: "physics", label: "Physics" },
              { value: "art", label: "Art" },
            ]}
          />
          <output data-testid="value">{value.join(",")}</output>
        </>
      );
    }

    it("yields the whole new set, in option order, not click order", async () => {
      const user = userEvent.setup();
      render(<Harness />);
      await user.click(screen.getByRole("checkbox", { name: "Art" }));
      await user.click(screen.getByRole("checkbox", { name: "Mathematics" }));
      expect(screen.getByTestId("value")).toHaveTextContent("maths,art");
      expect(screen.getByRole("checkbox", { name: "Physics" })).not.toBeChecked();
    });
  });

  describe("RadioGroup", () => {
    it("is one named group and reports the selected value", async () => {
      const onChange = vi.fn();
      const user = userEvent.setup();
      render(
        <RadioGroup
          aria-label="Type"
          value="course"
          onChange={onChange}
          options={[
            { value: "course", label: "Courses" },
            { value: "path", label: "Learning paths" },
          ]}
        />,
      );
      expect(screen.getByRole("radiogroup", { name: "Type" })).toBeInTheDocument();
      await user.click(screen.getByRole("radio", { name: "Learning paths" }));
      expect(onChange).toHaveBeenCalledWith("path");
    });

    it("checks only the selected option", () => {
      render(
        <RadioGroup
          aria-label="Type"
          value="path"
          onChange={() => {}}
          options={[
            { value: "course", label: "Courses" },
            { value: "path", label: "Learning paths" },
          ]}
        />,
      );
      expect(screen.getByRole("radio", { name: "Courses" })).not.toBeChecked();
      expect(screen.getByRole("radio", { name: "Learning paths" })).toBeChecked();
    });

    it("shares one radio name across the options", () => {
      render(
        <RadioGroup
          aria-label="Type"
          value="course"
          onChange={() => {}}
          options={[
            { value: "course", label: "Courses" },
            { value: "path", label: "Learning paths" },
          ]}
        />,
      );
      const names = screen
        .getAllByRole("radio")
        .map(radio => (radio as HTMLInputElement).name);
      expect(new Set(names).size).toBe(1);
    });
  });

  describe("NativeSelect", () => {
    it("reports the chosen value on change", () => {
      const onChange = vi.fn();
      render(
        <NativeSelect
          aria-label="Sort courses"
          value="popular"
          onChange={onChange}
          options={[
            { value: "popular", label: "Most popular" },
            { value: "rating", label: "Highest rated" },
          ]}
        />,
      );
      fireEvent.change(screen.getByRole("combobox", { name: "Sort courses" }), {
        target: { value: "rating" },
      });
      expect(onChange).toHaveBeenCalledWith("rating");
    });
  });

  describe("SearchInput", () => {
    it("reports typing and clears with its labelled button", async () => {
      function Harness() {
        const [value, setValue] = useState("");
        return <SearchInput label="Search topics" value={value} onChange={setValue} />;
      }
      const user = userEvent.setup();
      render(<Harness />);
      const field = screen.getByRole("searchbox", { name: "Search topics" });
      await user.type(field, "math");
      expect(field).toHaveValue("math");
      await user.click(screen.getByRole("button", { name: "Clear" }));
      expect(field).toHaveValue("");
    });
  });

  describe("Drawer", () => {
    // jsdom does not implement the modal dialog API; a browser does. This stub records the calls so
    // the test can assert that the component asks the platform to open and close, which is the whole
    // reason the drawer is a `<dialog>` rather than a hand-built overlay.
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    });
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    });

    beforeAll(() => {
      HTMLDialogElement.prototype.showModal = showModal;
      HTMLDialogElement.prototype.close = close;
    });

    afterAll(() => {
      // @ts-expect-error -- jsdom never had these; leave the globals as it made them.
      delete HTMLDialogElement.prototype.showModal;
      // @ts-expect-error -- as above.
      delete HTMLDialogElement.prototype.close;
    });

    it("asks the platform for a modal dialog when it opens", () => {
      showModal.mockClear();
      render(
        <Drawer open onClose={() => {}} title="Filters">
          <p>Panel</p>
        </Drawer>,
      );
      expect(showModal).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    });

    it("closes on Escape through the platform's cancel event", () => {
      const onClose = vi.fn();
      render(
        <Drawer open onClose={onClose} title="Filters">
          <p>Panel</p>
        </Drawer>,
      );
      fireEvent(screen.getByRole("dialog", { name: "Filters" }), new Event("cancel", { cancelable: true }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes from its labelled close button", async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(
        <Drawer open onClose={onClose} title="Filters">
          <p>Panel</p>
        </Drawer>,
      );
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
