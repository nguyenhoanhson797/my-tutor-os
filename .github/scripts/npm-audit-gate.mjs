#!/usr/bin/env node
// Gate an `npm audit --json` report against the documented allowlist.
//
//   npm audit --omit=dev --json > report.json || true
//   node .github/scripts/npm-audit-gate.mjs .github/audit/npm-allowlist.json < report.json
//
// Fails with exit code 1 when any advisory at or above the threshold
// (high by default) is not listed in the allowlist. The allowlist is a file
// so every accepted advisory carries an id, a reason and an owner, and the
// gate never silently lowers the bar.

import { readFileSync } from "node:fs";

const SEVERITIES = ["low", "moderate", "high", "critical"];
const THRESHOLD = process.env.AUDIT_THRESHOLD ?? "high";
const thresholdIndex = SEVERITIES.indexOf(THRESHOLD);
if (thresholdIndex === -1) {
  console.error(`npm-audit-gate: unknown threshold "${THRESHOLD}"`);
  process.exit(2);
}

const allowlistPath = process.argv[2];
if (!allowlistPath) {
  console.error("npm-audit-gate: usage: npm-audit-gate.mjs <allowlist.json>");
  process.exit(2);
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);

let report;
try {
  report = JSON.parse(Buffer.concat(chunks).toString("utf8"));
} catch (error) {
  console.error(`npm-audit-gate: could not parse the audit report: ${error.message}`);
  process.exit(2);
}

const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));
const accepted = new Set(
  (allowlist.accepted ?? []).flatMap((entry) => entry.advisories ?? []),
);

const failures = [];
const acceptedHits = [];

for (const [name, vulnerability] of Object.entries(report.vulnerabilities ?? {})) {
  const severityIndex = SEVERITIES.indexOf(vulnerability.severity);
  if (severityIndex < thresholdIndex) continue;

  const advisories = (vulnerability.via ?? [])
    .filter((via) => typeof via === "object" && via !== null)
    .map((via) => {
      const match = /GHSA-[a-z0-9-]+/i.exec(via.url ?? "");
      return match ? match[0] : null;
    })
    .filter(Boolean);

  if (advisories.length === 0) {
    failures.push({ name, severity: vulnerability.severity, advisories: [], reason: "no advisory id" });
    continue;
  }

  if (advisories.every((id) => accepted.has(id))) {
    acceptedHits.push({ name, severity: vulnerability.severity, advisories });
    continue;
  }

  failures.push({
    name,
    severity: vulnerability.severity,
    advisories: advisories.filter((id) => !accepted.has(id)),
    reason: "advisory not allowlisted",
  });
}

for (const hit of acceptedHits) {
  console.log(`accepted  ${hit.name} (${hit.severity}) ${hit.advisories.join(", ")}`);
}

if (failures.length > 0) {
  console.error("");
  for (const failure of failures) {
    console.error(`BLOCKED   ${failure.name} (${failure.severity}): ${failure.reason}`);
    for (const id of failure.advisories) {
      console.error(`          https://github.com/advisories/${id}`);
    }
  }
  console.error("");
  console.error("Fix the dependency, or add the advisory to .github/audit/npm-allowlist.json with an owner and a reason.");
  process.exit(1);
}

console.log(`npm-audit-gate: no unaccepted ${THRESHOLD} advisories`);
