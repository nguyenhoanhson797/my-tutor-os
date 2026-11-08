import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import designPlugin from "@/eslint/design-plugin.mjs";

// Runs the real rule through the ESLint API on in-memory TSX. Parsing uses espree with JSX on.
const linter = new Linter({ configType: "flat" });
const RULE = "design/no-raw-design-classes";
const MESSAGE =
  "Use theme-owned names (rounded-chip|control|card|panel, shadow-control|card|raised|popover, role colours). See DESIGN_SYSTEM.md.";

function lint(code: string) {
  return linter.verify(
    code,
    [
      {
        files: ["**/*.tsx"],
        plugins: { design: designPlugin },
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: "module",
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { [RULE]: "error" },
      },
    ],
    "probe.tsx",
  );
}

const rawHits = (code: string) => lint(code).filter(message => message.ruleId === RULE && message.messageId !== undefined);
const rawErrors = (code: string) => lint(code).filter(message => message.message === MESSAGE);

describe("design/no-raw-design-classes: violations", () => {
  it("reports each raw pattern on a className string once", () => {
    const messages = lint('export const A = () => <div className="rounded-lg bg-slate-100" />;');
    expect(messages.map(message => message.message)).toEqual([MESSAGE, MESSAGE]);
    expect(messages.every(message => message.severity === 2)).toBe(true);
  });

  it("reports the exact configured message text", () => {
    expect(rawErrors('export const A = () => <div className="rounded-lg" />;')).toHaveLength(1);
  });

  it("reports a raw class inside a template literal in a className expression", () => {
    const messages = rawHits("export const A = ({ x }) => <div className={`flex ${x} rounded-lg`} />;");
    expect(messages).toHaveLength(1);
  });

  it("reports raw classes inside a conditional and a cn call", () => {
    expect(rawHits('export const A = ({ on }) => <div className={on ? "shadow-sm" : "p-2"} />;')).toHaveLength(1);
    expect(rawHits('import { cn } from "x";\nexport const A = () => <div className={cn("text-red-600")} />;')).toHaveLength(1);
  });

  it("reports a raw value inside a style object", () => {
    expect(
      rawHits('export const A = () => <div style={{ boxShadow: "0 0 0 1px rgba(0,0,0,.5)" }} />;'),
    ).toHaveLength(1);
  });

  it("reports hex inside a class-like string", () => {
    expect(rawHits('export const A = () => <div className="#fff" />;')).toHaveLength(1);
  });

  it("reports brand-as-text and palette text in a plain class-like string", () => {
    expect(rawHits('export const cls = "text-primary text-sm";')).toHaveLength(1);
    expect(rawHits('export const cls = "bg-slate-100 text-sm";')).toHaveLength(1);
  });
});

describe("design/no-raw-design-classes: tricky strings that must match", () => {
  const MUST_MATCH_IN_CLASSNAME = [
    "hover:rounded-lg",
    "md:shadow-sm",
    "bg-slate-100/50",
    "text-primary",
    "border-white/10",
    "rounded-xs",
    "rgba(0,0,0,.5)",
    "#fff",
  ];
  for (const value of MUST_MATCH_IN_CLASSNAME) {
    it(`flags ${value} in a className`, () => {
      expect(rawHits(`export const A = () => <div className="${value}" />;`).length).toBeGreaterThan(0);
    });
  }

  it("flags a bare utility-like constant", () => {
    expect(rawHits('export const tile = "text-primary";')).toHaveLength(1);
  });
});

describe("design/no-raw-design-classes: tricky strings that must not match", () => {
  const MUST_NOT_MATCH_IN_CLASSNAME = [
    "rounded-control",
    "rounded-card",
    "shadow-card",
    "shadow-control",
    "bg-primary",
    "text-brand-text",
    "text-primary-foreground",
    "bg-blackout",
    "text-whiteboard",
  ];
  for (const value of MUST_NOT_MATCH_IN_CLASSNAME) {
    it(`does not flag ${value} in a className`, () => {
      expect(rawHits(`export const A = () => <div className="${value}" />;`)).toEqual([]);
    });
  }

  it("does not flag a CSS box-shadow declaration in a style value", () => {
    expect(
      rawHits('export const A = () => <div style={{ boxShadow: "box-shadow: var(--shadow-popover);" }} />;'),
    ).toEqual([]);
  });

  it("does not flag an anchor, an id or a URL", () => {
    expect(rawHits('export const A = () => <a href="#section">x</a>;')).toEqual([]);
    expect(rawHits('export const A = () => <a href="#add-course">x</a>;')).toEqual([]);
    expect(rawHits('export const A = () => <div id="#abc123" />;')).toEqual([]);
    expect(rawHits('export const url = "https://example.com/rounded-lg";')).toEqual([]);
  });

  it("does not flag prose that is not class-like", () => {
    expect(rawHits('export const note = "// rounded corners";')).toEqual([]);
    expect(rawHits('export const label = "Rounded corners and shadows";')).toEqual([]);
  });
});

describe("design/no-raw-design-classes: escape hatch", () => {
  it("allows a raw value when the same line carries the marker with a reason", () => {
    expect(
      rawHits(
        'export const A = () => <div className="rounded-lg" /* design-allow-raw: legacy embed radius from the vendor */ />;',
      ),
    ).toEqual([]);
  });

  it("allows a raw value when the line directly above carries the marker with a reason", () => {
    const code = [
      "// design-allow-raw: fixed code surface the syntax colours are tuned against",
      'export const A = () => <div className="bg-slate-100" />;',
    ].join("\n");
    expect(rawHits(code)).toEqual([]);
  });

  it("does not allow a raw value two lines below the marker", () => {
    const code = [
      "// design-allow-raw: some reason",
      "export const B = 1;",
      'export const A = () => <div className="bg-slate-100" />;',
    ].join("\n");
    expect(rawHits(code)).toHaveLength(1);
  });

  it("treats a marker without a reason as an error of its own", () => {
    const messages = lint(
      'export const A = () => <div className="rounded-lg" /* design-allow-raw: */ />;',
    );
    const ids = messages.map(message => message.message);
    expect(ids).toContain("design-allow-raw: needs a one-line reason after the marker.");
    expect(ids).toContain(MESSAGE);
  });

  it("reports a marker without a reason even when no raw value follows it", () => {
    const messages = lint("// design-allow-raw:\nexport const B = 1;");
    expect(messages.map(message => message.message)).toEqual([
      "design-allow-raw: needs a one-line reason after the marker.",
    ]);
  });
});
