import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyOps, OpError, type CourseContent, type DraftOp } from "@/features/studio/draft/applyOps";
import { invertOps } from "@/features/studio/draft/history";

// The fixtures in application/tests/fixtures/draft_ops are literal output of the
// Python apply_ops. They are the contract for this port: every success case must
// match exactly (no normalisation) and every error case must report the same
// {index, reason} pair.
const fixtureDir = join(process.cwd(), "..", "tests", "fixtures", "draft_ops");

interface SuccessFixture {
  name: string;
  input: Record<string, unknown>;
  ops: Record<string, unknown>[];
  expected: Record<string, unknown>;
}

interface ErrorFixture {
  name: string;
  input: Record<string, unknown>;
  ops: Record<string, unknown>[];
  error: { index: number; reason: string };
}

function readFixture<T>(file: string): T {
  return JSON.parse(readFileSync(join(fixtureDir, file), "utf8")) as T;
}

const successFiles = readdirSync(fixtureDir)
  .filter(file => file.endsWith(".json") && file !== "errors.json")
  .sort();

function run(content: unknown, ops: ReadonlyArray<unknown>) {
  return applyOps(content as CourseContent, ops as unknown as DraftOp[]);
}

function captureError(content: unknown, ops: ReadonlyArray<unknown>): OpError {
  try {
    run(content, ops);
  } catch (error) {
    expect(error).toBeInstanceOf(OpError);
    return error as OpError;
  }
  throw new Error("Expected applyOps to throw");
}

const moduleId = "10000000-0000-4000-8000-000000000001";
const lessonId = "20000000-0000-4000-8000-000000000001";
const blockId = "30000000-0000-4000-8000-000000000001";

function emptyContent(): Record<string, unknown> {
  return {
    title: "Block types",
    modules: [
      {
        id: moduleId,
        title: "Module",
        position: 0,
        lessons: [{ id: lessonId, title: "Lesson", position: 0, blocks: [] }],
      },
    ],
  };
}

function addBlockOp(type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    op: "add_block",
    lesson_id: lessonId,
    index: 0,
    ...extra,
    block: { id: blockId, type, schemaVersion: 1, data },
  };
}

function firstBlock(result: CourseContent): Record<string, unknown> {
  return result.modules[0].lessons[0].blocks[0] as unknown as Record<string, unknown>;
}

describe("applyOps success contract", () => {
  it("covers the 15 success fixtures", () => {
    expect(successFiles).toHaveLength(15);
  });

  for (const file of successFiles) {
    it(file, () => {
      const fixture = readFixture<SuccessFixture>(file);
      expect(run(fixture.input, fixture.ops)).toEqual(fixture.expected);
    });
  }

  it("covers multi_op, append_at_len and update_block_rename", () => {
    expect(successFiles).toEqual(
      expect.arrayContaining(["multi_op.json", "append_at_len.json", "update_block_rename.json"]),
    );
  });
});

describe("applyOps error contract", () => {
  const cases = readFixture<{ cases: ErrorFixture[] }>("errors.json").cases;

  it("covers the 19 error fixtures", () => {
    expect(cases).toHaveLength(19);
  });

  for (const fixture of cases) {
    it(fixture.name, () => {
      const error = captureError(fixture.input, fixture.ops);
      expect({ index: error.index, code: error.code }).toEqual({
        index: fixture.error.index,
        code: fixture.error.reason,
      });
    });
  }

  it("classifies the four patch and op-level block keys as invalid_payload", () => {
    const classifierCases = [
      "update_module patch with blocks is invalid_payload, not invalid_block",
      "update_lesson patch with block is invalid_payload, not invalid_block",
      "add_module with an op-level blocks key is invalid_payload, not invalid_block",
      "remove_block with an op-level blocks key is invalid_payload, not invalid_block",
    ];
    for (const name of classifierCases) {
      const fixture = cases.find(item => item.name === name);
      expect(fixture, name).toBeDefined();
      const error = captureError(fixture!.input, fixture!.ops);
      expect(error.code, name).toBe("invalid_payload");
    }
  });
});

describe("invertOps contract", () => {
  for (const file of successFiles) {
    it(`undoes ${file}`, () => {
      const fixture = readFixture<SuccessFixture>(file);
      const before = run(fixture.input, []);
      const inverse = invertOps(before, fixture.ops as unknown as DraftOp[]);
      expect(run(fixture.expected, inverse as unknown as Record<string, unknown>[])).toEqual(before);
    });
  }
});

interface BlockFixture {
  input: Record<string, unknown>;
  cases: { name: string; data: Record<string, unknown>; expected: Record<string, unknown> }[];
}

const blockFixture = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "fixtures", "studio", "block_types.json"), "utf8"),
) as BlockFixture;

describe("block schema defaults", () => {
  it("covers the 11 block types the draft_ops fixtures do not exercise", () => {
    expect(blockFixture.cases).toHaveLength(13);
  });

  for (const item of blockFixture.cases) {
    it(`${item.name} normalises like the Python schema`, () => {
      const result = run(blockFixture.input, [addBlockOp(item.name, item.data)]);
      expect(firstBlock(result)).toEqual(item.expected);
    });
  }
});

describe("block envelope parity", () => {
  it("drops explicit null presentation, completionPolicy and sourceRefs", () => {
    const op = {
      op: "add_block",
      lesson_id: lessonId,
      index: 0,
      block: {
        id: blockId,
        type: "rich_text",
        schemaVersion: 1,
        data: { markdown: "x" },
        presentation: null,
        completionPolicy: null,
        sourceRefs: null,
      },
    };
    const result = run(emptyContent(), [op]);
    expect(firstBlock(result)).toEqual({
      id: blockId,
      type: "rich_text",
      schemaVersion: 1,
      data: { markdown: "x" },
      visibility: "learner",
    });
  });

  it("accepts an asset video with an empty url like Python", () => {
    const assetId = "40000000-0000-4000-8000-000000000001";
    const result = run(emptyContent(), [
      addBlockOp("video", { asset_id: assetId, url: "", title: "Integers" }),
    ]);
    expect(firstBlock(result)).toEqual({
      id: blockId,
      type: "video",
      schemaVersion: 1,
      data: { asset_id: assetId, url: "", title: "Integers" },
      visibility: "learner",
    });
  });

  it("invalid_block wins when a block error and an op-level extra coexist", () => {
    const op = addBlockOp("quiz.true_false", { prompt: "Missing answer" }, { extra: true });
    const error = captureError(emptyContent(), [op]);
    expect({ index: error.index, code: error.code }).toEqual({ index: 0, code: "invalid_block" });
  });

  it("invalid_block wins when a parent extra and a nested block error coexist", () => {
    const badBlock = {
      id: blockId,
      type: "quiz.true_false",
      schemaVersion: 1,
      data: { prompt: "Missing answer" },
    };
    const cases = [
      {
        op: "add_lesson",
        module_id: moduleId,
        index: 1,
        lesson: {
          id: "20000000-0000-4000-8000-000000000002",
          title: "Bad lesson",
          position: 1,
          extra: true,
          blocks: [badBlock],
        },
      },
      {
        op: "add_module",
        index: 1,
        module: {
          id: "10000000-0000-4000-8000-000000000002",
          title: "Bad module",
          position: 1,
          extra: true,
          lessons: [
            {
              id: "20000000-0000-4000-8000-000000000003",
              title: "Bad lesson",
              position: 0,
              blocks: [badBlock],
            },
          ],
        },
      },
    ];
    for (const op of cases) {
      const error = captureError(emptyContent(), [op]);
      expect({ index: error.index, code: error.code }, op.op).toEqual({
        index: 0,
        code: "invalid_block",
      });
    }
  });
});

describe("markdown entity safety", () => {
  const unsafe = [
    { name: "encoded https image", markdown: "![x](https&colon;//evil.example/i.png)" },
    { name: "encoded javascript scheme", markdown: "[x](javascript&colon;alert(1))" },
  ];

  for (const item of unsafe) {
    it(`rejects ${item.name} like Python html.unescape`, () => {
      const error = captureError(emptyContent(), [addBlockOp("rich_text", { markdown: item.markdown })]);
      expect({ index: error.index, code: error.code }).toEqual({ index: 0, code: "invalid_block" });
    });
  }

  it("keeps the original entity text after a safe check", () => {
    const result = run(emptyContent(), [addBlockOp("rich_text", { markdown: "Tom &amp; Jerry" })]);
    expect(firstBlock(result).data).toEqual({ markdown: "Tom &amp; Jerry" });
  });
});

describe("authoring metadata defaults", () => {
  it("fills course defaults, lesson topics and omits null difficulty", () => {
    const result = run(emptyContent(), []);
    expect(result).toMatchObject({
      topic: "",
      level: "beginner",
      language: "en",
      visibility: "private",
    });
    expect(result.modules[0].lessons[0].topics).toEqual([]);
    expect(result.modules[0]).not.toHaveProperty("difficulty");
    expect(result.modules[0].lessons[0]).not.toHaveProperty("difficulty");
    expect(result).not.toHaveProperty("cover_asset_id");
  });

  it("normalises supplied authoring metadata", () => {
    const content = {
      ...emptyContent(),
      cover_asset_id: "40000000-0000-4000-8000-00000000000A",
      topic: "Algebra",
      level: "advanced",
      language: "vi",
      visibility: "unlisted",
      modules: [
        {
          id: moduleId,
          title: "Module",
          position: 0,
          difficulty: "intermediate",
          lessons: [
            {
              id: lessonId,
              title: "Lesson",
              position: 0,
              difficulty: "advanced",
              topics: ["equations", "fractions"],
              blocks: [],
            },
          ],
        },
      ],
    };
    const result = run(content, []);
    expect(result).toMatchObject({
      cover_asset_id: "40000000-0000-4000-8000-00000000000a",
      topic: "Algebra",
      level: "advanced",
      language: "vi",
      visibility: "unlisted",
    });
    expect(result.modules[0].difficulty).toBe("intermediate");
    expect(result.modules[0].lessons[0]).toMatchObject({
      difficulty: "advanced",
      topics: ["equations", "fractions"],
    });
  });

  it("accepts difficulty and topics through update patches and supports undo", () => {
    const before = run(emptyContent(), []);
    const ops = [
      { op: "update_module", id: moduleId, patch: { difficulty: "beginner" } },
      { op: "update_lesson", id: lessonId, patch: { difficulty: "advanced", topics: ["a", "b"] } },
    ];
    const after = run(before, ops);
    expect(after.modules[0].difficulty).toBe("beginner");
    expect(after.modules[0].lessons[0]).toMatchObject({ difficulty: "advanced", topics: ["a", "b"] });
    expect(run(after, invertOps(before, ops as unknown as DraftOp[]))).toEqual(before);
  });

  it("rejects topics on update_module and null topics on update_lesson", () => {
    const moduleTopics = captureError(emptyContent(), [
      { op: "update_module", id: moduleId, patch: { topics: [] } },
    ]);
    expect(moduleTopics.code).toBe("invalid_payload");
    const lessonTopics = captureError(emptyContent(), [
      { op: "update_lesson", id: lessonId, patch: { topics: null } },
    ]);
    expect(lessonTopics.code).toBe("invalid_payload");
  });
});

describe("normalized single-block updates", () => {
  const first = "30000000-0000-4000-8000-000000000001";
  const second = "30000000-0000-4000-8000-000000000002";

  it("match the generic path and keep untouched blocks identical", () => {
    const base = run(emptyContent(), []);
    const withHeading = run(base, [
      {
        op: "add_block",
        lesson_id: lessonId,
        index: 0,
        block: { id: first, type: "heading", schemaVersion: 1, data: { text: "First", level: 2 } },
      },
    ]);
    const withBlocks = run(withHeading, [
      {
        op: "add_block",
        lesson_id: lessonId,
        index: 1,
        block: { id: second, type: "rich_text", schemaVersion: 1, data: { markdown: "Before" } },
      },
    ]);
    const op = {
      op: "update_block",
      id: second,
      block: { id: second, type: "rich_text", schemaVersion: 1, data: { markdown: "After" } },
    } as unknown as DraftOp;
    const fast = applyOps(withBlocks, [op], { assumeNormalized: true });
    const generic = applyOps(withBlocks, [op]);
    expect(fast).toEqual(generic);
    expect(fast.modules[0].lessons[0].blocks[1].data).toEqual({ markdown: "After" });
    // The sibling keeps its identity: this is what lets the canvas skip it.
    expect(fast.modules[0].lessons[0].blocks[0]).toBe(withBlocks.modules[0].lessons[0].blocks[0]);
    expect(fast.modules[0]).not.toBe(withBlocks.modules[0]);
    expect(fast).not.toBe(withBlocks);
  });

  it("reports not_found like the generic path", () => {
    const base = run(emptyContent(), []);
    const op = {
      op: "update_block",
      id: blockId,
      block: { id: blockId, type: "heading", schemaVersion: 1, data: { text: "x", level: 2 } },
    } as unknown as DraftOp;
    let caught: unknown;
    try {
      applyOps(base, [op], { assumeNormalized: true });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpError);
    expect((caught as OpError).index).toBe(0);
    expect((caught as OpError).code).toBe("not_found");
  });
});
