import "./setup";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetLibraryDialog } from "@/features/studio/assets/AssetLibraryDialog";
import { UploadAssetButton } from "@/features/studio/assets/UploadAssetButton";
import ExternalDropGuard from "@/shared/app/ExternalDropGuard";
import { transferFiles, transferHasFiles, transferHasFolder } from "@/shared/upload/assetDrop";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

/** The names of the files that reached POST /assets, in order. */
let uploaded: string[] = [];

function route(path: string, options?: { method?: string; body?: unknown }) {
  const method = options?.method ?? "GET";
  if (path === "/assets" && method === "POST") {
    uploaded.push((options?.body as File).name);
    return Promise.resolve({ id: `a${uploaded.length}`, status: "quarantined" });
  }
  if (path.endsWith("/scan")) return Promise.resolve({});
  if (path.startsWith("/assets?")) {
    return Promise.resolve({
      // Every upload is immediately approved, so the scan poll settles on the
      // first attempt.
      items: uploaded.map((_, index) => ({
        id: `a${index + 1}`,
        url: `/api/v1/assets/a${index + 1}/content`,
        mime_type: "image/png",
        size_bytes: 3,
        expires_at: null,
        status: "approved",
      })),
      next_cursor: null,
    });
  }
  return Promise.reject(new Error(`unexpected ${method} ${path}`));
}

beforeEach(() => {
  uploaded = [];
  api.mockReset();
  api.mockImplementation(route);
});

interface DragShape {
  folder?: boolean;
  text?: boolean;
}

/**
 * A DataTransfer-shaped object. jsdom implements neither DataTransfer nor
 * DragEvent, so the components are written to read only these fields.
 */
function drag(files: File[], { folder = false, text = false }: DragShape = {}) {
  const entries = files.length
    ? files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory: folder }) }))
    : folder
      ? [{ webkitGetAsEntry: () => ({ isDirectory: true }) }]
      : [];
  return {
    types: text ? ["text/plain"] : ["Files"],
    files,
    items: entries,
  };
}

function png(name: string) {
  return new File(["png"], name, { type: "image/png" });
}

describe("drop transfer helpers", () => {
  it("separates file drags from text drags", () => {
    expect(transferHasFiles(drag([png("a.png")]))).toBe(true);
    expect(transferHasFiles(drag([], { text: true }))).toBe(false);
    expect(transferHasFiles(null)).toBe(false);
  });

  it("reports dropped folders and lists the files in order", () => {
    expect(transferHasFolder(drag([png("a.png")]))).toBe(false);
    expect(transferHasFolder(drag([png("a.png")], { folder: true }))).toBe(true);
    expect(transferFiles(drag([png("a.png"), png("b.png")])).map(file => file.name)).toEqual([
      "a.png",
      "b.png",
    ]);
  });
});

describe("upload surface drops", () => {
  it("uploads a dropped file through the same request as the picker", async () => {
    const onApproved = vi.fn();
    render(<UploadAssetButton label="Upload image" onApproved={onApproved} pollDelayMs={1} />);

    const surface = document.querySelector("[data-asset-drop]");
    expect(surface).not.toBeNull();
    fireEvent.drop(surface as Element, { dataTransfer: drag([png("cover.png")]) });

    await waitFor(() => expect(onApproved).toHaveBeenCalled());
    expect(uploaded).toEqual(["cover.png"]);
  });

  it("keeps the first file on a single-value surface and says so", async () => {
    const onApproved = vi.fn();
    render(<UploadAssetButton label="Upload image" onApproved={onApproved} pollDelayMs={1} />);

    fireEvent.drop(document.querySelector("[data-asset-drop]") as Element, {
      dataTransfer: drag([png("first.png"), png("second.png")]),
    });

    expect(
      await screen.findByText("Using the first file; 1 other was not uploaded."),
    ).toBeInTheDocument();
    await waitFor(() => expect(onApproved).toHaveBeenCalled());
    expect(uploaded).toEqual(["first.png"]);
  });

  it("names how many files the first-only surface ignored", async () => {
    render(<UploadAssetButton label="Upload image" onApproved={vi.fn()} pollDelayMs={1} />);

    fireEvent.drop(document.querySelector("[data-asset-drop]") as Element, {
      dataTransfer: drag([png("first.png"), png("second.png"), png("third.png")]),
    });

    expect(
      await screen.findByText("Using the first file; 2 others were not uploaded."),
    ).toBeInTheDocument();
    expect(uploaded).toEqual(["first.png"]);
  });

  it("refuses a folder before anything is written", async () => {
    render(<UploadAssetButton label="Upload image" onApproved={vi.fn()} pollDelayMs={1} />);

    const folderDrag = drag([png("photos")], { folder: true });
    fireEvent.drop(document.querySelector("[data-asset-drop]") as Element, {
      dataTransfer: folderDrag,
    });

    expect(
      await screen.findByText("Folders cannot be uploaded. Choose files instead."),
    ).toBeInTheDocument();
    expect(uploaded).toEqual([]);
  });

  it("ignores a text drag without an error", () => {
    render(<UploadAssetButton label="Upload image" onApproved={vi.fn()} pollDelayMs={1} />);

    fireEvent.drop(document.querySelector("[data-asset-drop]") as Element, {
      dataTransfer: drag([], { text: true }),
    });

    expect(screen.queryByText(/Folders cannot|not include a file|Using the first file/)).toBeNull();
    expect(uploaded).toEqual([]);
  });

  it("uploads every file dropped on the asset library", async () => {
    render(
      <AssetLibraryDialog open onCancel={vi.fn()} onSelect={vi.fn()} pollDelayMs={1} />,
    );

    const surface = document.querySelector("[data-asset-drop]");
    expect(surface).not.toBeNull();
    fireEvent.drop(surface as Element, {
      dataTransfer: drag([png("one.png"), png("two.png")]),
    });

    await waitFor(() => expect(uploaded).toEqual(["one.png", "two.png"]));
    expect(screen.queryByText(/Using the first file/)).toBeNull();
  });
});

describe("the window drop guard", () => {
  it("swallows a file dropped outside an upload surface, so the window does not navigate", () => {
    render(<ExternalDropGuard />);

    // dispatchEvent returns false when the event was cancelled.
    expect(fireEvent.drop(document.body, { dataTransfer: drag([png("a.png")]) })).toBe(false);
  });

  it("does not swallow a file dropped on an upload surface", () => {
    render(
      <>
        <ExternalDropGuard />
        <div data-asset-drop="true">
          <span data-testid="surface">drop here</span>
        </div>
      </>,
    );

    expect(fireEvent.drop(screen.getByTestId("surface"), { dataTransfer: drag([png("a.png")]) })).toBe(
      true,
    );
  });

  it("leaves a bare file input's native drop alone", () => {
    render(
      <>
        <ExternalDropGuard />
        <input type="file" aria-label="Pick a file" />
      </>,
    );

    expect(
      fireEvent.drop(screen.getByLabelText("Pick a file"), { dataTransfer: drag([png("a.png")]) }),
    ).toBe(true);
  });

  it("leaves text and link drags alone", () => {
    render(<ExternalDropGuard />);

    expect(fireEvent.drop(document.body, { dataTransfer: drag([], { text: true }) })).toBe(true);
  });

  it("does not swallow a file dropped on the composer", () => {
    render(
      <>
        <ExternalDropGuard />
        <textarea aria-label="Message" />
      </>,
    );

    // The composer holds no files, but the drop must still not navigate away.
    expect(
      fireEvent.drop(screen.getByLabelText("Message"), { dataTransfer: drag([png("a.png")]) }),
    ).toBe(false);
  });
});
