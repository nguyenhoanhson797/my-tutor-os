import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DesignGalleryPage } from "@/features/design/GalleryPage";
import { THEME_IDS, THEMES } from "@/shared/design/generated/tokens";

// The brief's example used brand #5b21b6, which the label-contrast gate rejects
// (2.26:1 against the inherited Pop label). #c4b5fd keeps the same shape and passes.
const DEMO_JSON =
  '{"schemaVersion":1,"id":"demo","label":"Demo","description":"d","extends":"pop","roles":{"brand":"#c4b5fd"}}';
const HOSTILE_JSON = '{"roles":{"brand":"url(x)"}}';

function pageSnapshot() {
  return {
    html: Array.from(document.documentElement.attributes)
      .map(attribute => `${attribute.name}=${attribute.value}`)
      .join(" "),
    preference: window.localStorage.getItem("mytutoros-theme"),
    colorMode: window.localStorage.getItem("mytutoros-color-mode"),
    runtimeStyle: document.getElementById("mt-runtime-theme")?.textContent ?? null,
  };
}

function paste(json: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Theme JSON" }), {
    target: { value: json },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
}

function demoWrappers(): Element[] {
  return Array.from(document.querySelectorAll('[data-theme="demo"]'));
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("design gallery theme preview", () => {
  it("renders each built-in theme in every mode it supports", () => {
    const expected = THEME_IDS.reduce((count, id) => count + (THEMES[id].hasDark ? 2 : 1), 0);
    const { container } = render(<DesignGalleryPage />);
    expect(container.querySelectorAll("[data-theme-frame]")).toHaveLength(expected);
  });

  it("applies pasted JSON only to its own wrapper and leaves the page theme alone", () => {
    window.localStorage.setItem("mytutoros-theme", "mytutor");
    const before = pageSnapshot();
    render(<DesignGalleryPage />);
    paste(DEMO_JSON);
    expect(screen.queryByTestId("theme-preview-errors")).toBeNull();
    expect(demoWrappers()).toHaveLength(1);
    expect(demoWrappers()[0]).toHaveAttribute("data-theme-frame");
    expect(pageSnapshot()).toEqual(before);
  });

  it("lists validator errors for hostile JSON and changes nothing", () => {
    render(<DesignGalleryPage />);
    const before = pageSnapshot();
    paste(HOSTILE_JSON);
    const errors = screen.getByTestId("theme-preview-errors");
    expect(within(errors).getAllByRole("listitem").length).toBeGreaterThan(0);
    expect(demoWrappers()).toHaveLength(0);
    expect(pageSnapshot()).toEqual(before);
  });

  it("keeps the last valid preview untouched when new JSON is rejected", () => {
    render(<DesignGalleryPage />);
    paste(DEMO_JSON);
    const [wrapper] = demoWrappers();
    const style = wrapper.getAttribute("style");
    paste(HOSTILE_JSON);
    expect(screen.getByTestId("theme-preview-errors")).toBeInTheDocument();
    expect(demoWrappers()).toEqual([wrapper]);
    expect(wrapper.getAttribute("style")).toBe(style);
  });

  it("explains text that is not JSON", () => {
    render(<DesignGalleryPage />);
    paste("{not json");
    expect(screen.getByTestId("theme-preview-errors")).toHaveTextContent(
      "The text is not valid JSON.",
    );
  });

  it("leaves no preview style or page attribute behind after unmount", () => {
    const before = pageSnapshot();
    const { unmount } = render(<DesignGalleryPage />);
    paste(DEMO_JSON);
    unmount();
    expect(demoWrappers()).toHaveLength(0);
    expect(pageSnapshot()).toEqual(before);
  });
});
