import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LessonBlocks } from "@/features/platform/blocks/LessonBlocks";
import type { LearnerBlock } from "@/features/platform/contracts";

// The server projects reader content. The shared renderer repeats the projection
// for learner and public views, so instructor-only blocks and answer keys never reach the DOM.
const spy = vi.hoisted(() => ({ project: vi.fn() }));

vi.mock("@/features/platform/contracts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/platform/contracts")>();
  return {
    ...actual,
    projectLearnerBlocks: (blocks: Parameters<typeof actual.projectLearnerBlocks>[0]) => {
      spy.project(blocks);
      return actual.projectLearnerBlocks(blocks);
    },
  };
});

describe("learner block projection in the shared renderer", () => {
  const blocks = [
    { id: "heading", type: "heading", schemaVersion: 1, data: { level: 2, text: "Requests" } },
  ] as LearnerBlock[];

  it("projects learner blocks before rendering them", () => {
    spy.project.mockClear();
    render(<LessonBlocks blocks={blocks} mode="learn" />);
    expect(spy.project).toHaveBeenCalledWith(blocks);
  });

  it("projects public preview blocks before rendering them", () => {
    spy.project.mockClear();
    render(<LessonBlocks blocks={blocks} mode="preview" />);
    expect(spy.project).toHaveBeenCalledWith(blocks);
  });
});
