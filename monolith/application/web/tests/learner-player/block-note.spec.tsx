import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BlockNote } from "@/features/player/BlockNote";
import { LessonSessionProvider } from "@/features/player/useLessonSession";
import { platformFetch } from "@/shared/api/platform";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values
        ? key.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => String(values[name] ?? ""))
        : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual =
    await vi.importActual<typeof import("@/shared/api/platform")>("@/shared/api/platform");
  return { ...actual, platformFetch: vi.fn() };
});

const blocks = [
  {
    id: "b1",
    type: "heading",
    schemaVersion: 1,
    data: { text: "The proof of Pythagoras for everyone and more", level: 2 },
  },
  { id: "b2", type: "rich_text", schemaVersion: 1, data: { markdown: "A short body." } },
];

const release = {
  id: "r1",
  course_id: "c1",
  title: "Course",
  description: "",
  release_number: 1,
  content_hash: "h",
  published_at: "2026-04-01T00:00:00Z",
  modules: [
    {
      id: "m1",
      title: "Module",
      position: 1,
      lessons: [{ id: "l1", title: "Lesson", position: 1, blocks }],
    },
  ],
};

const reader = {
  enrollment_id: "e1",
  release_id: "r1",
  lesson: { id: "l1", title: "Lesson", position: 1, blocks },
  asset_refs: [],
  progress: { completed_block_ids: [], resume_block_id: null, practice_state: {} },
  assessment_policy: { max_attempts: 2, feedback: "immediate" },
};

function noteFor(blockId: string, text = "") {
  return {
    enrollment_id: "e1",
    block_id: blockId,
    text,
    reflection: "",
    bookmarked: false,
    updated_at: "2026-04-30T10:00:00Z",
  };
}

function baseRespond(path: string, options?: { method?: string; body?: unknown }): unknown {
  const base = path.split("?")[0];
  if (base === "/enrollments/e1") {
    return {
      id: "e1",
      release_id: "r1",
      course_id: "c1",
      learner_id: "u1",
      status: "active",
      resume_lesson_id: "l1",
      completed_lesson_ids: [],
      progress_percent: 10,
    };
  }
  if (base === "/releases/r1") return release;
  if (base === "/enrollments/e1/lessons/l1") return reader;
  if (base === "/learning-profile") {
    return { revision: 1, availability: [], preferences: { time_zone: "UTC" } };
  }
  if (base === "/agent/status") return { available: true, reason: null, model: "test-model" };
  if (base === "/enrollments/e1/notes/b1") {
    if (options?.method === "PUT") {
      return { ...noteFor("b1"), text: (options.body as { text: string }).text };
    }
    return noteFor("b1", "Existing thought");
  }
  if (base === "/enrollments/e1/notes/b2") return noteFor("b2");
  return {};
}

function renderNote(blockIndex: number) {
  return render(
    <LessonSessionProvider enrollmentId="e1" lessonId="l1">
      <BlockNote block={blocks[blockIndex] as never} />
    </LessonSessionProvider>,
  );
}

describe("BlockNote (the inline note card)", () => {
  beforeEach(() => {
    vi.mocked(platformFetch).mockImplementation(
      async (path: string, options?: { method?: string; body?: unknown }) =>
        baseRespond(path, options) as never,
    );
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("names its button after the block's first words, with the card closed", async () => {
    renderNote(0);
    const button = await screen.findByRole("button", {
      name: "Private note on The proof of Pythagoras for everyone…",
    });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Note")).not.toBeInTheDocument();
  });

  it("opens a card for its own block with the type tag and the block's title", async () => {
    renderNote(0);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Private note on The proof of Pythagoras for everyone…",
      }),
    );

    const card = await screen.findByRole("region", { name: "Private note" });
    expect(card).toHaveTextContent("Heading");
    expect(card).toHaveTextContent("The proof of Pythagoras for everyone…");
    expect(await screen.findByDisplayValue("Existing thought")).toBeInTheDocument();
  });

  it("saves the edit to this block's note", async () => {
    renderNote(0);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Private note on The proof of Pythagoras for everyone…",
      }),
    );
    const note = await screen.findByDisplayValue("Existing thought");
    fireEvent.change(note, { target: { value: "Remember the converse." } });
    fireEvent.click(screen.getByRole("button", { name: "Save private note" }));

    await waitFor(() =>
      expect(vi.mocked(platformFetch)).toHaveBeenCalledWith(
        "/enrollments/e1/notes/b1",
        expect.objectContaining({
          method: "PUT",
          body: expect.objectContaining({ text: "Remember the converse." }),
        }),
      ),
    );
  });

  it("closes on Escape and on the close button", async () => {
    renderNote(0);
    const button = await screen.findByRole("button", {
      name: "Private note on The proof of Pythagoras for everyone…",
    });
    fireEvent.click(button);
    await screen.findByRole("region", { name: "Private note" });

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Private note" })).not.toBeInTheDocument(),
    );

    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Close note" }));
    expect(screen.queryByRole("region", { name: "Private note" })).not.toBeInTheDocument();
  });
});
