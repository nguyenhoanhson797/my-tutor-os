import assert from "node:assert/strict";
import test from "node:test";

import { accountRoleLabelKey } from "../lib/account-role";
import { loadLocaleBundle } from "./helpers/locale-files";

test("all account roles retain distinct display labels", () => {
  assert.equal(accountRoleLabelKey("admin"), "Admin");
  assert.equal(accountRoleLabelKey("teacher"), "Teacher");
  assert.equal(accountRoleLabelKey("student"), "Student");
  assert.equal(accountRoleLabelKey("user"), "User");

  for (const language of ["en", "zh", "de", "fr", "uk", "pl"]) {
    // The runtime namespace: core app + core settings + every surface catalog.
    const labels = loadLocaleBundle(process.cwd(), language);
    for (const role of ["Teacher", "Student"]) {
      assert.ok(labels[role], `${language} is missing ${role}`);
      assert.notEqual(labels[role], labels.User, `${language} displays ${role} as User`);
    }
  }
});
