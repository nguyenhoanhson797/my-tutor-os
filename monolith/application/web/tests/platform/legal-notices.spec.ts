import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The notices are a legal statement about what this product runs, and they have
// been wrong before: the terms told users MinIO was the only AGPL component
// while PyMuPDF was imported by the service. These assertions pin the facts
// that are cheap to check from source. The full component audit, with versions
// and upstream links, is monolith/application/THIRD_PARTY_NOTICES.md.

const webRoot = process.cwd();
const repoRoot = path.resolve(webRoot, "..", "..", "..");
const legalDir = path.join(webRoot, "features", "platform", "legal");

const LOCK = path.join(repoRoot, "monolith", "application", "requirements", "lock.txt");
const NOTICES = path.join(repoRoot, "monolith", "application", "THIRD_PARTY_NOTICES.md");
const TERMS = path.join(legalDir, "legal-content.ts");
const PAGE = path.join(legalDir, "LicensesPage.tsx");

function read(file: string): string {
  return readFileSync(file, "utf8");
}

describe("open-source notices", () => {
  it("names PyMuPDF in every notice while the lockfile installs it", () => {
    // PyMuPDF is AGPL-3.0. If it is still a dependency, every surface that
    // tells a user what the service runs has to name it.
    const installed = /^pymupdf==/m.test(read(LOCK));
    expect(installed).toBe(true);

    for (const file of [TERMS, PAGE, NOTICES]) {
      expect(read(file), `${path.basename(file)} must name PyMuPDF`).toMatch(/pymupdf/i);
    }
  });

  it("does not claim that a single component is the only AGPL one", () => {
    for (const file of [TERMS, PAGE]) {
      expect(read(file)).not.toMatch(/only AGPL component/i);
    }
  });

  it("keeps the upstream attribution and its copyright line", () => {
    const notices = read(NOTICES);
    expect(notices).toMatch(/HKUDS\/DeepTutor/);
    expect(notices).toMatch(/Data Intelligence Lab, The University of Hong Kong/);
  });

  it("does not show the removed draft banner on the notices page", () => {
    // The owner removed the "Draft - pending legal review" banner from
    // /licenses on 2026-12-19, as was done for privacy and terms on
    // 2026-12-04. Removing it is not a legal review, so it must not return
    // and must not be replaced by a claim that the copy was reviewed.
    expect(read(PAGE)).not.toMatch(/Draft - pending legal review/);
  });
});
