import "./setup";
import { useState } from "react";
import { App } from "antd";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BlockCanvas } from "@/features/studio/canvas/BlockCanvas";
import { BlockEditor } from "@/features/studio/editors/BlockEditor";
import type { AuthorBlock } from "@/shared/contracts/platform";
import { BLOCK_TYPES, createBlock } from "@/features/studio/model";
import { InspectorPanel } from "@/features/studio/builder/InspectorPanel";
import { RichTextEditor } from "@/features/studio/editors/RichTextEditor";
import { VideoEditor } from "@/features/studio/editors/mediaEditors";
import { applyOps, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import { StudioProvider } from "@/features/studio/StudioContext";
import { block, contentOf, lesson, makeDraft, module, renderWorkspace, workspace } from "./helpers";
import { canvasSettled, stubViewport } from "./lazy-canvas";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/platform", async importOriginal => ({
  ...(await importOriginal<typeof import("@/shared/api/platform")>()),
  platformFetch: api,
}));

beforeEach(() => {
  // The canvas chunk is fetched before anything inside it exists.
  api.mockReset();
  api.mockResolvedValue({
    items: [
      {
        id: "asset-1",
        url: "/api/v1/assets/asset-1/content",
        mime_type: "image/png",
        size_bytes: 1200,
        expires_at: null,
        status: "approved",
      },
    ],
    next_cursor: null,
  });
});

function fixture() {
  return contentOf([
    module("m1", "Module 1", 0, [
      lesson("l1", "Lesson 1", 0, [
        block("b1", "quiz.single_choice", {
          prompt: "What does a response return?",
          options: [
            { id: "o1", text: "Data or status" },
            { id: "o2", text: "A database" },
          ],
          answer: { option_id: "o1" },
          explanation: "The server returns a status and data.",
        }),
        block("b2", "flashcards", {
          cards: [
            { id: "c1", front: "HTTP stands for?", back: "HyperText Transfer Protocol" },
            { id: "c2", front: "GET means?", back: "Read a resource" },
          ],
        }),
        block("b3", "callout", { markdown: "Key idea", variant: "info" }),
        block("b4", "image", { asset_id: null, alt: "Diagram" }),
      ]),
    ]),
  ]);
}

describe("inline editors", () => {
  it("edits a quiz prompt, options, correct answer and explanation", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas rightRail={<InspectorPanel />} />, {
      content,
      lessonId: "l1",
      blockId: "b1",
    });
    const prompt = await screen.findByLabelText("Question");
    fireEvent.change(prompt, { target: { value: "Updated question?" } });
    fireEvent.blur(prompt);
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b1",
          block: expect.objectContaining({
            data: expect.objectContaining({ prompt: "Updated question?" }),
          }),
        }),
      ]),
    );

    fireEvent.click(screen.getByLabelText("Mark option 2 correct"));
    expect(draft.dispatch).toHaveBeenLastCalledWith([
      expect.objectContaining({
        op: "update_block",
        id: "b1",
        block: expect.objectContaining({
          data: expect.objectContaining({ answer: { option_id: "o2" } }),
        }),
      }),
    ]);

    const explanation = screen.getByLabelText("Explanation");
    fireEvent.change(explanation, { target: { value: "Because it returns status." } });
    fireEvent.blur(explanation);
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b1",
          block: expect.objectContaining({
            data: expect.objectContaining({ explanation: "Because it returns status." }),
          }),
        }),
      ]),
    );
  });

  it("adds and reorders flashcard cards", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas rightRail={<InspectorPanel />} />, {
      content,
      lessonId: "l1",
      blockId: "b2",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add card" }));
    const addCall = (draft.dispatch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0][0] as {
      block: { data: { cards: { id: string; front: string }[] } };
    };
    expect(addCall.block.data.cards).toHaveLength(3);

    fireEvent.click(screen.getByRole("button", { name: "Move card 1 down" }));
    const moveCall = (draft.dispatch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0][0] as {
      block: { data: { cards: { id: string }[] } };
    };
    expect(moveCall.block.data.cards.map(card => card.id)[0]).toBe("c2");
  });

  it("switches the callout variant", async () => {
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas rightRail={<InspectorPanel />} />, {
      content,
      lessonId: "l1",
      blockId: "b3",
    });
    fireEvent.change(await screen.findByRole("combobox", { name: "Callout style" }), {
      target: { value: "warning" },
    });
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b3",
          block: expect.objectContaining({
            data: expect.objectContaining({ variant: "warning" }),
          }),
        }),
      ]),
    );
  });

  it("opens the author's uploads and lists an approved asset with no course parent", async () => {
    const content = fixture();
    renderWorkspace(<BlockCanvas rightRail={<InspectorPanel />} />, { content, lessonId: "l1", blockId: "b4" });
    fireEvent.click(await screen.findByRole("button", { name: "Choose image" }));
    expect(await screen.findByText("Your uploads")).toBeInTheDocument();
    expect(await screen.findByText("Approved")).toBeInTheDocument();
    // Human label, not the raw MIME type.
    expect(within(await screen.findByRole("dialog")).getByText("Image")).toBeInTheDocument();
    expect(screen.queryByText("image/png")).toBeNull();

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

describe("all block editors", () => {
  it("mounts an editor for every block type", () => {
    const content = fixture();
    for (const type of BLOCK_TYPES) {
      const view = renderWorkspace(<BlockEditor block={createBlock(type)} />, {
        content,
        lessonId: "l1",
      });
      expect(view.container.firstChild).not.toBeNull();
      view.unmount();
    }
  });
});

describe("one editing surface per block", () => {
  it("edits the block exactly once, on the canvas", async () => {
    const content = fixture();
    renderWorkspace(
      <BlockCanvas rightRail={<InspectorPanel />} />,
      { content, lessonId: "l1", blockId: "b1" },
    );
    await canvasSettled();
    // b1 is a quiz; its Question field exists once, in its card.
    const fields = screen.getAllByLabelText("Question");
    expect(fields).toHaveLength(1);
    expect(fields[0].closest("[data-canvas-block]")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Block settings" })).toBeInTheDocument();
  });

  it("keeps a single rich text surface for a rich text block, on the canvas", async () => {
    const content = contentOf([
      module("m1", "Module 1", 0, [lesson("l1", "Lesson 1", 0, [block("r1", "rich_text", { markdown: "Body" })])]),
    ]);
    renderWorkspace(
      <BlockCanvas rightRail={<InspectorPanel />} />,
      { content, lessonId: "l1", blockId: "r1" },
    );
    await canvasSettled();
    const surfaces = screen.getAllByLabelText("Rich text editor");
    expect(surfaces).toHaveLength(1);
    // The one surface is the selected canvas block; the inspector only points there.
    expect(surfaces[0].closest("[data-canvas-block]")).not.toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Block settings" })).queryByLabelText(
        "Rich text editor",
      ),
    ).toBeNull();
  });
});

describe("editor value synchronisation", () => {
  it("re-syncs the video URL when the draft changes outside the field", () => {
    const content = fixture();
    const video = block("v1", "video", {
      title: "Intro",
      url: "https://www.youtube.com/embed/first",
    }) as Extract<AuthorBlock, { type: "video" }>;
    const view = renderWorkspace(<VideoEditor block={video} />, { content });
    const input = screen.getByLabelText("Embed URL");
    expect(input).toHaveValue("https://www.youtube.com/embed/first");

    view.rerender(
      workspace(
        <VideoEditor
          block={{
            ...video,
            data: { ...video.data, url: "https://www.youtube.com/embed/second" },
          }}
        />,
        { content },
      ),
    );
    expect(screen.getByLabelText("Embed URL")).toHaveValue(
      "https://www.youtube.com/embed/second",
    );
  });

  it("re-syncs rich text when the draft value changes (undo)", () => {
    const content = fixture();
    const onChange = vi.fn();
    const view = renderWorkspace(<RichTextEditor value="Alpha" onChange={onChange} />, {
      content,
    });
    expect(view.container.textContent).toContain("Alpha");

    view.rerender(workspace(<RichTextEditor value="Beta" onChange={onChange} />, { content }));
    expect(view.container.textContent).toContain("Beta");
  });
});

  it("uploads a lesson asset from the library and attaches the approved file", async () => {
    api.mockImplementation((path: string, options?: { method?: string }) => {
      if (path === "/assets" && options?.method === "POST") {
        return Promise.resolve({ id: "fresh", status: "quarantined" });
      }
      if (path === "/assets/fresh/scan") return Promise.resolve({});
      if (path.startsWith("/assets?")) {
        return Promise.resolve({
          items: [
            {
              id: "fresh",
              url: "/api/v1/assets/fresh/content",
              mime_type: "image/png",
              size_bytes: 20,
              expires_at: null,
              status: "approved",
            },
          ],
          next_cursor: null,
        });
      }
      return Promise.resolve({ items: [], next_cursor: null });
    });
    const content = fixture();
    const { draft } = renderWorkspace(<BlockCanvas rightRail={<InspectorPanel />} />, {
      content,
      lessonId: "l1",
      blockId: "b4",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Choose image" }));
    const file = new File(["x"], "diagram.png", { type: "image/png" });
    fireEvent.change(await screen.findByLabelText("Upload file"), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByText("Approved")).toBeInTheDocument(),
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Your uploads" })).getByRole("button", {
        name: /Image/,
      }),
    );
    await waitFor(() =>
      expect(draft.dispatch).toHaveBeenLastCalledWith([
        expect.objectContaining({
          op: "update_block",
          id: "b4",
          block: expect.objectContaining({
            data: expect.objectContaining({ asset_id: "fresh" }),
          }),
        }),
      ]),
    );
  });

function StatefulCanvas({
  initial,
  onOps,
}: {
  initial: CourseContent;
  onOps: (ops: DraftOp[]) => void;
}) {
  const [content, setContent] = useState(initial);
  const draft = {
    ...makeDraft(initial),
    content,
    dispatch: (ops: DraftOp[]) => {
      onOps(ops);
      setContent(current => (current ? applyOps(current, ops) : current));
    },
  };
  return (
    <App>
      <StudioProvider
        courseId="course"
        draft={draft}
        lessonId={L}
        blockId={B}
        selectLesson={vi.fn()}
        selectBlock={vi.fn()}
        reload={vi.fn()}
        sync={vi.fn()}
      >
        <BlockCanvas rightRail={<InspectorPanel />} />
      </StudioProvider>
    </App>
  );
}

const M = "10000000-0000-4000-8000-000000000001";
const L = "20000000-0000-4000-8000-000000000001";
const B = "30000000-0000-4000-8000-000000000001";

describe("inline editing and the rendered block agree", () => {
  it("types in the canvas, dispatches one op, and the block keeps the value", async () => {
    stubViewport();
    const ops: DraftOp[][] = [];
    const initial = contentOf([
      module(M, "Module 1", 0, [lesson(L, "Lesson 1", 0, [block(B, "heading", { text: "Old heading", level: 2 })])]),
    ]);
    render(<StatefulCanvas initial={initial} onOps={batch => ops.push(batch)} />);
    const field = await screen.findByLabelText("Heading text");
    fireEvent.change(field, { target: { value: "Updated heading" } });
    fireEvent.blur(field);
    const last = ops.at(-1)?.[0];
    expect(last).toEqual({
      op: "update_block",
      id: B,
      block: expect.objectContaining({
        data: expect.objectContaining({ text: "Updated heading" }),
      }),
    });
    expect(screen.getByLabelText("Heading text")).toHaveValue("Updated heading");
    expect(screen.queryByDisplayValue("Old heading")).toBeNull();
  });
});
