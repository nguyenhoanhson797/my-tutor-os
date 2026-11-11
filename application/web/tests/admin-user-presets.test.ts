import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const adminApi = readFileSync(
  path.resolve(process.cwd(), "lib/admin-api.ts"),
  "utf8",
);
const createUserDialog = readFileSync(
  path.resolve(
    process.cwd(),
    "features/multi-user/components/admin/CreateUserDialog.tsx",
  ),
  "utf8",
);
// The editor keeps its state machine and renders the shared policy controls
// from GrantEditorParts.
const grantEditor = [
  readFileSync(
    path.resolve(process.cwd(), "features/multi-user/components/GrantEditor.tsx"),
    "utf8",
  ),
  readFileSync(
    path.resolve(
      process.cwd(),
      "features/multi-user/components/GrantEditorParts.tsx",
    ),
    "utf8",
  ),
].join("\n");
const en = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "locales/en/app.json"), "utf8"),
) as Record<string, string>;
const zh = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "locales/zh/app.json"), "utf8"),
) as Record<string, string>;

test("admin user creation sends the selected preset", () => {
  assert.match(
    adminApi,
    /export type AccountPreset = "standard" \| "learner" \| "custom"/,
  );
  assert.match(
    adminApi,
    /body: JSON\.stringify\(\{ username, password, preset \}\)/,
  );
  assert.match(
    createUserDialog,
    /\["standard", "learner", "custom"\] as const/,
  );
  assert.match(createUserDialog, /aria-pressed=\{preset === value\}/);
});

test("grant editing exposes the server-enforced learning policy controls", () => {
  assert.match(grantEditor, /learning_policy: conservativeLearningPolicy\(\)/);
  assert.match(grantEditor, /allowed_surfaces: \["chat", "reading"\]/);
  assert.match(grantEditor, /toggleReadingMaterial/);
  assert.match(grantEditor, /toggleReadingExtension/);
  assert.match(
    grantEditor,
    /checked=\{grant\.learning_policy\.reading\.allow_upload\}/,
  );
});

test("account preset copy is present in both supported locales", () => {
  const keys = [
    "Account preset",
    "Learner",
    "Preset: {{preset}}",
    "Learning policy",
    "Enable learning policy",
    "Age band",
    "Assigned reading materials",
    "Allow learner uploads",
    "Reading extensions",
  ];
  for (const key of keys) {
    assert.ok(key in en, `missing English key: ${key}`);
    assert.ok(key in zh, `missing Chinese key: ${key}`);
    assert.notEqual(en[key], "");
    assert.notEqual(zh[key], "");
  }
});
