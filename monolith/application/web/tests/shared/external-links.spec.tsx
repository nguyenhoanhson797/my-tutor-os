import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExternalLinks } from "@/shared/app/ExternalLinks";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) MyTutorOS/0.0.5 Chrome/140.0.0.0 Electron/45.4.1 Safari/537.36";

function setDesktopUserAgent() {
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value: DESKTOP_UA,
  });
}

function renderLink() {
  render(
    <>
      <ExternalLinks />
      <a href="https://example.test/handbook" target="_blank" rel="noreferrer">
        Handbook
      </a>
    </>,
  );
  return screen.getByRole("link", { name: "Handbook" });
}

afterEach(() => {
  cleanup();
  delete window.mytutorosDesktop;
  Object.defineProperty(window.navigator, "userAgent", {
    configurable: true,
    value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) jsdom",
  });
});

describe("desktop external links", () => {
  it("hands a new-window link to the desktop bridge", () => {
    setDesktopUserAgent();
    const openExternal = vi.fn();
    window.mytutorosDesktop = { openExternal };
    const link = renderLink();

    fireEvent.click(link);

    expect(openExternal).toHaveBeenCalledWith("https://example.test/handbook");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers the address when the desktop has no bridge yet", async () => {
    setDesktopUserAgent();
    const link = renderLink();

    fireEvent.click(link);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("https://example.test/handbook")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("leaves the browser's new tab alone", () => {
    const link = renderLink();

    fireEvent.click(link);

    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
