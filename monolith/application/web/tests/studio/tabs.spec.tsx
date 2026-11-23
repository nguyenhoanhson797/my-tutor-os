import "./setup";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoverUpload } from "@/features/studio/tabs/CourseTab";
import { PreviewTab } from "@/features/studio/tabs/PreviewTab";
import { PublishAction } from "@/features/studio/tabs/PublishAction";
import { ReleaseHistory } from "@/features/studio/releases/ReleaseHistory";
import { DraftStatusBanner } from "@/features/studio/DraftStatusBanner";
import { SettingsTab } from "@/features/studio/tabs/SettingsTab";
import { DraftSaveError } from "@/features/studio/draft/useCourseDraft";
import { block, contentOf, lesson, module, renderWorkspace, makeDraft } from "./helpers";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

const course = {
  id: "course",
  tenant_id: "tenant",
  title: "Course title",
  description: "",
  revision: 3,
  modules: [],
  topic: "",
  level: "beginner",
  language: "en",
  visibility: "private",
  objectives: [],
  prerequisites: [],
};

let assetStatus: "pending" | "approved" = "pending";

const quizPreviewBlock = {
  id: "b1",
  type: "quiz.true_false",
  schemaVersion: 1,
  visibility: "learner",
  data: {
    prompt: "The sky is blue.",
    answer: { value: true },
    explanation: "Secret explanation",
  },
};
let previewBlocks: unknown[] = [quizPreviewBlock];

function route(path: string, options?: { method?: string; body?: unknown }) {
  const method = options?.method ?? "GET";
  if (path === "/courses/course" && method === "GET") return Promise.resolve(course);
  if (path === "/courses/course" && method === "PATCH") {
    return Promise.resolve({ ...course, revision: 4, ...(options?.body as object) });
  }
  if (path === "/assets" && method === "POST") {
    return Promise.resolve({ id: "a1", status: "quarantined" });
  }
  if (path === "/assets/a1/scan") return Promise.resolve({});
  if (path.startsWith("/assets?")) {
    const items = [
      {
        id: "a1",
        url: assetStatus === "approved" ? "/api/v1/assets/a1/content" : null,
        mime_type: "image/png",
        size_bytes: 10,
        expires_at: null,
        status: assetStatus,
      },
    ];
    return Promise.resolve({ items, next_cursor: null });
  }
  if (path === "/courses/course/validate") {
    return Promise.resolve({
      valid: false,
      issues: [
        {
          lesson_id: "l1",
          block_id: "b1",
          path: "b1",
          code: "asset_required",
          message: "Upload a file for this block before publishing",
        },
      ],
    });
  }
  if (path === "/courses/course/publish") return Promise.resolve({ id: "r9" });
  if (path.startsWith("/courses/course/releases/diff")) {
    return Promise.resolve({
      from_release_id: "r1",
      to_release_id: "r2",
      added_block_ids: ["b9"],
      removed_block_ids: ["b8"],
      changed_block_ids: ["b7"],
      outline_changed: true,
    });
  }
  if (path.startsWith("/courses/course/releases")) {
    return Promise.resolve({
      items: [
        {
          id: "r1",
          course_id: "course",
          release_number: 1,
          content_hash: "a",
          published_at: "2026-10-01T00:00:00Z",
        },
        {
          id: "r2",
          course_id: "course",
          release_number: 2,
          content_hash: "b",
          published_at: "2026-10-02T00:00:00Z",
        },
      ],
      next_cursor: null,
    });
  }
  if (path.startsWith("/courses/course/grants")) {
    return Promise.resolve({ items: [], next_cursor: null });
  }
  if (path.startsWith("/catalog/my-listings")) {
    return Promise.resolve({ items: [], next_cursor: null });
  }
  if (path === "/courses/course/preview") {
    return Promise.resolve({
      ...course,
      modules: [
        {
          id: "m1",
          title: "Module 1",
          position: 0,
          lessons: [
            {
              id: "l1",
              title: "Lesson 1",
              position: 0,
              blocks: previewBlocks,
            },
          ],
        },
      ],
    });
  }
  return Promise.resolve(null);
}

beforeEach(() => {
  api.mockReset();
  assetStatus = "pending";
  previewBlocks = [quizPreviewBlock];
  api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) =>
    route(path, options),
  );
});

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [block("b1", "image", { asset_id: null, alt: "Diagram" })]),
    ]),
  ]);
}

describe("CourseTab cover upload", () => {
  it("shows Scanning until the cover is approved, then reports it", async () => {
    const onApproved = vi.fn();
    const content = fixture();
    renderWorkspace(<CoverUpload onApproved={onApproved} pollDelayMs={50} />, { content });
    const file = new File(["x"], "cover.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload cover"), { target: { files: [file] } });
    expect(await screen.findByText("Scanning")).toBeInTheDocument();
    assetStatus = "approved";
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith("a1"), { timeout: 3000 });
    expect(await screen.findByText("Approved")).toBeInTheDocument();

    // A fresh upload has no course parent yet; scoping the poll to a course
    // would never see it and the cover would never bind.
    const assetCalls = api.mock.calls
      .map(call => call[0])
      .filter((path): path is string => typeof path === "string" && path.startsWith("/assets?"));
    expect(assetCalls.length).toBeGreaterThan(0);
    for (const path of assetCalls) {
      expect(path).toContain("mine=true");
      expect(path).not.toContain("course_id");
    }
  });
});

describe("PreviewTab", () => {
  it("never shows answers or explanations", async () => {
    renderWorkspace(<PreviewTab />, { content: fixture() });
    expect(await screen.findByText("The sky is blue.")).toBeInTheDocument();
    expect(screen.queryByText("Secret explanation")).toBeNull();
    expect(screen.queryByText(/answer/i)).toBeNull();
  });

  it("resolves uploaded assets so images render, without treating the course id as a cursor", async () => {
    assetStatus = "approved";
    previewBlocks = [
      {
        id: "b1",
        type: "image",
        schemaVersion: 1,
        visibility: "learner",
        data: { asset_id: "a1", alt: "Diagram" },
      },
    ];
    renderWorkspace(<PreviewTab />, { content: fixture() });

    expect(await screen.findByAltText("Diagram")).toHaveAttribute(
      "src",
      "/api/v1/assets/a1/content",
    );
    const assetCalls = api.mock.calls
      .map(call => call[0])
      .filter((path): path is string => typeof path === "string" && path.startsWith("/assets?"));
    expect(assetCalls.length).toBeGreaterThan(0);
    for (const path of assetCalls) {
      expect(path).toContain("mine=true");
      // The course id is not a cursor: sending it makes the backend reject the page.
      expect(path).not.toContain("cursor=");
    }
  });
});

describe("ReleaseHistory", () => {
  it("lists added, changed and removed blocks in the latest diff", async () => {
    renderWorkspace(<ReleaseHistory />, { content: fixture() });
    expect(await screen.findByText("Release 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compare latest releases" }));
    expect(await screen.findByText("Added blocks")).toBeInTheDocument();
    // Diff rows are readable labels, not raw block ids.
    expect(screen.queryByText("b9")).toBeNull();
    expect(screen.getAllByText("Block 1")).toHaveLength(3);
  });
});

describe("PublishAction", () => {
  it("validates first and links each issue to its block", async () => {
    renderWorkspace(<PublishAction />, { content: fixture() });
    fireEvent.click(screen.getByRole("button", { name: "Publish release" }));
    expect(
      await screen.findByText("It becomes the live version learners see, with 1 lessons."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const link = await screen.findByRole("link", {
      name: "Upload a file for this block before publishing",
    });
    expect(link).toHaveAttribute("href", "/create/courses/course/builder?lesson=l1&block=b1");
    expect(api).toHaveBeenCalledWith("/courses/course/validate", expect.objectContaining({ method: "POST" }));
    expect(api).not.toHaveBeenCalledWith(
      "/courses/course/publish",
      expect.anything(),
    );
  });

  it("publishes with the fresh revision after validation passes", async () => {
    api.mockImplementation((path: string, options?: { method?: string }) => {
      if (path === "/courses/course/validate") return Promise.resolve({ valid: true, issues: [] });
      if (path === "/courses/course" && !options?.method) {
        return Promise.resolve({ ...course, revision: 7 });
      }
      return route(path, options);
    });
    renderWorkspace(<PublishAction />, { content: fixture() });
    fireEvent.click(screen.getByRole("button", { name: "Publish release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/courses/course/publish",
        expect.objectContaining({ method: "POST", revision: 7 }),
      ),
    );
  });
});

describe("SettingsTab", () => {
  it("explains a public course needs a listing and saves visibility", async () => {
    const content = { ...fixture(), visibility: "private" as const };
    const reload = vi.fn();
    renderWorkspace(<SettingsTab />, { content, reload });
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "Visibility" }));
    fireEvent.click(await screen.findByTitle("Public"));
    expect(
      await screen.findByText("A public course needs a listing before learners can find it."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Submit a listing" })).toHaveAttribute(
      "href",
      "#listing",
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/courses/course",
        expect.objectContaining({ method: "PATCH", body: { visibility: "public" } }),
      ),
    );
    expect(reload).toHaveBeenCalled();
  });

  // The failure this pins: a raw "License identifier" text box where a licence is a pick from a short list.
  it("picks a common licence from a list and saves the same identifier string", async () => {
    renderWorkspace(<SettingsTab />, { content: fixture() });
    expect(screen.queryByRole("textbox", { name: "Other license" })).toBeNull();
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "License" }));
    fireEvent.click(await screen.findByTitle("CC BY 4.0"));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/courses/course",
        expect.objectContaining({
          method: "PATCH",
          body: {
            license: {
              id: "CC-BY-4.0",
              attribution: [],
              allow_edit: true,
              allow_remix: false,
              allow_export: false,
            },
          },
        }),
      ),
    );
  });

  it("keeps a licence outside the list under Other, shows it, and saves an edit to it", async () => {
    const content = {
      ...fixture(),
      license: { id: "MIT", attribution: [], allow_edit: true, allow_remix: true, allow_export: false },
    };
    renderWorkspace(<SettingsTab />, { content });
    const other = await screen.findByRole("textbox", { name: "Other license" });
    expect(other).toHaveValue("MIT");
    fireEvent.change(other, { target: { value: "Apache-2.0" } });
    fireEvent.blur(other);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/courses/course",
        expect.objectContaining({
          body: {
            license: {
              id: "Apache-2.0",
              attribution: [],
              allow_edit: true,
              allow_remix: true,
              allow_export: false,
            },
          },
        }),
      ),
    );
  });

  it("reveals the text field for Other without saving until the identifier changes", async () => {
    renderWorkspace(<SettingsTab />, { content: fixture() });
    fireEvent.mouseDown(await screen.findByRole("combobox", { name: "License" }));
    fireEvent.click(await screen.findByTitle("Other"));
    expect(await screen.findByRole("textbox", { name: "Other license" })).toHaveValue("all-rights-reserved");
    expect(api).not.toHaveBeenCalledWith("/courses/course", expect.objectContaining({ method: "PATCH" }));
  });

  // The failure this pins: a license write built from the last render, so it reverts a newer change made before the reload.
  it("merges a license switch into the stored license, not the one from the last render", async () => {
    const stored = { id: "CC0-1.0", attribution: [], allow_edit: true, allow_remix: false, allow_export: false };
    api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) =>
      path === "/courses/course" && (options?.method ?? "GET") === "GET"
        ? Promise.resolve({ ...course, license: stored })
        : route(path, options),
    );
    renderWorkspace(<SettingsTab />, { content: fixture() });
    fireEvent.click(await screen.findByRole("switch", { name: "Allow remixing" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/courses/course",
        expect.objectContaining({
          method: "PATCH",
          body: { license: { ...stored, allow_remix: true } },
        }),
      ),
    );
  });

  // The failure this pins: the picker keeping a license that was never saved, so an author publishes under the wrong one.
  it("shows the saved license again when saving the picked one fails", async () => {
    api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) =>
      path === "/courses/course" && options?.method === "PATCH"
        ? Promise.reject(new Error("The course changed. Reload and try again."))
        : route(path, options),
    );
    renderWorkspace(<SettingsTab />, { content: fixture() });
    const combobox = await screen.findByRole("combobox", { name: "License" });
    fireEvent.mouseDown(combobox);
    fireEvent.click(await screen.findByTitle("CC BY 4.0"));
    expect(await screen.findByText("The course changed. Reload and try again.")).toBeInTheDocument();
    await waitFor(() =>
      expect(combobox.closest(".ant-select")).toHaveTextContent("All rights reserved"),
    );
  });

  it("has one Release history heading and a sentence for the empty sharing list", async () => {
    renderWorkspace(<SettingsTab />, { content: fixture() });
    expect(await screen.findByText("Release 2")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Release history" })).toHaveLength(1);
    expect(screen.getByText("Not shared with anyone yet.")).toBeInTheDocument();
    expect(screen.queryByText("No grants yet.")).toBeNull();
  });
});

describe("Publish guard", () => {
  it("refuses a blocked draft without flushing or opening the confirmation", () => {
    const draft = { ...makeDraft(fixture()), status: "invalid" as const };
    renderWorkspace(<PublishAction />, { content: fixture(), draft });
    expect(screen.getByRole("button", { name: "Publish release" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Publish release" }));
    expect(draft.flush).not.toHaveBeenCalled();
    expect(screen.queryByText("Publish this release?")).toBeNull();
    expect(api).not.toHaveBeenCalledWith(
      "/courses/course/validate",
      expect.anything(),
    );
  });

  it("does not validate when the pending batch fails to save", async () => {
    const draft = makeDraft(fixture());
    (draft.flush as ReturnType<typeof vi.fn>).mockRejectedValue(
      new DraftSaveError("offline"),
    );
    renderWorkspace(<PublishAction />, { content: fixture(), draft });
    fireEvent.click(screen.getByRole("button", { name: "Publish release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(
      await screen.findByText("Resolve the draft status before publishing."),
    ).toBeInTheDocument();
    expect(api).not.toHaveBeenCalledWith(
      "/courses/course/validate",
      expect.anything(),
    );
  });
});

describe("DraftStatusBanner", () => {
  it("names the rejected reason in plain language instead of the server code", () => {
    const draft = {
      ...makeDraft(fixture()),
      status: "invalid" as const,
      rejected: [
        { op: "update_block" as const, id: "b1", block: block("b1", "image", { asset_id: null, alt: "x" }) },
      ],
      error: { index: 0, reason: "invalid_block" },
    };
    renderWorkspace(<DraftStatusBanner />, { content: fixture(), draft });
    expect(screen.getByText(/A block is not valid for its type/)).toBeInTheDocument();
    expect(screen.queryByText(/invalid_block/)).toBeNull();
  });
});

describe("Listing latest release", () => {
  it("submits the newest release and names its state", async () => {
    api.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith("/courses/course/releases")) {
        return Promise.resolve({
          items: [
            {
              id: "r2",
              course_id: "course",
              release_number: 2,
              content_hash: "b",
              published_at: "2026-10-02T00:00:00Z",
            },
            {
              id: "r1",
              course_id: "course",
              release_number: 1,
              content_hash: "a",
              published_at: "2026-10-01T00:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (path.startsWith("/catalog/my-listings")) {
        return Promise.resolve({
          items: [{ id: "l1", release_id: "r2", state: "pending" }],
          next_cursor: null,
        });
      }
      if (path === "/catalog/listings" && options?.method === "POST") {
        return Promise.resolve({ id: "l1", release_id: "r2", state: "pending" });
      }
      return route(path, options);
    });
    renderWorkspace(<SettingsTab />, { content: fixture() });
    expect(await screen.findByText("Listing state: In review")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Resubmit listing" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/catalog/listings",
        expect.objectContaining({
          method: "POST",
          body: expect.objectContaining({ release_id: "r2" }),
        }),
      ),
    );
  });
});
