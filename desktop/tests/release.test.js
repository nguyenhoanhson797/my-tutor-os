const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const desktop = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(desktop, name), "utf8");

const builder = read("electron-builder.yml");
const releaseScript = read("scripts/release.ps1");
const feedConfig = require("../config/update.json");
const pkg = require("../package.json");
const update = require("../src/update");

/**
 * The release identity is stated in three files that nobody reads together: electron-builder's
 * publish URL (what the build records), the app's feed (what every install asks), and the release
 * script's -Repo (where the installer and latest.yml are uploaded). A drift in any one of them
 * breaks self-update silently - the app only finds out when it asks a feed that has no release.
 */
function publishedRepo() {
  const match = /url:\s*https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/latest\/download\//.exec(builder);
  return match ? match[1] : null;
}

test("the build, the app feed and the release script name the same releases repository", () => {
  const repo = publishedRepo();
  assert.ok(repo, "electron-builder declares a GitHub releases feed");
  assert.equal(
    feedConfig.feedUrl,
    `https://github.com/${repo}/releases/latest/download/`,
    "the app's default feed is the build's publish target",
  );
  const scriptRepo = /\[string\]\$Repo\s*=\s*'([^']+)'/.exec(releaseScript);
  assert.ok(scriptRepo, "release.ps1 has a default -Repo");
  assert.equal(scriptRepo[1], repo, "the release script publishes to the repository the app reads");
});

test("the app's own feed rules accept the configured feed", () => {
  // A URL with credentials, a query, or plain http outside loopback is refused at runtime; the
  // shipped default must be one those rules accept.
  assert.equal(update.normalizeFeedUrl(feedConfig.feedUrl), feedConfig.feedUrl);
  assert.match(feedConfig.feedUrl, /^https:\/\//);
  assert.ok(feedConfig.feedUrl.endsWith("/"), "the manifest name is appended to the feed base");
});

test("the artifact name is the one the release script looks for and the local feed can serve", () => {
  const match = /artifactName:\s*(\S+)/.exec(builder);
  assert.ok(match, "electron-builder sets an artifactName");
  const name = match[1].replace("${version}", pkg.version).replace("${ext}", "exe");
  assert.equal(name, `${pkg.productName}-Setup-${pkg.version}.exe`);
  // release.ps1 must expect exactly what electron-builder writes, or the build check fails late.
  assert.match(releaseScript, /\$installerName\s*=\s*"MyTutorOS-Setup-\$Version\.exe"/);
  // scripts/serve-feed.mjs allows exactly this shape, so a release can be rehearsed over loopback.
  assert.match(name, /^MyTutorOS-Setup-[\w.+-]+\.exe$/);
});

test("the packaged version is plain semver that the updater can compare", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(update.compareVersions(pkg.version, pkg.version), 0);
});

test("release.ps1 refuses to build from a working tree with uncommitted work", () => {
  // The probe is untracked, so the tree is dirty no matter what else the developer has open.
  const probe = path.join(desktop, "tests", ".dirty-probe");
  fs.writeFileSync(probe, "probe\n", "utf8");
  try {
    const result = spawnSync(
      "pwsh",
      [
        "-NoProfile",
        "-File",
        path.join(desktop, "scripts", "release.ps1"),
        "-Version",
        "0.0.0",
        "-SkipRuntime",
        "-SkipWeb",
      ],
      { cwd: desktop, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(result.error, undefined, `pwsh could not run: ${result.error}`);
    assert.notEqual(result.status, 0, "the script must fail on a dirty tree");
    const output = `${result.stdout || ""}${result.stderr || ""}`;
    assert.match(output, /not committed/i);
    assert.match(output, /\.dirty-probe/);
  } finally {
    fs.rmSync(probe, { force: true });
  }
});

test("the release script marks the tree while it builds and clears the mark in one finally", () => {
  // A build runs from a worktree no agent lives in, so the marker file is the only way a session
  // can answer "is something building here?". It must be written before the build and removed on
  // every exit path, or the next person waits forever on a lock that is not real.
  assert.match(releaseScript, /\. \(Join-Path \$PSScriptRoot 'release-lock\.ps1'\)/, "the lock helpers are imported");
  const checkAt = releaseScript.indexOf("Assert-NoReleaseLock");
  const writeAt = releaseScript.indexOf("New-ReleaseLock -Desktop $desktop");
  assert.ok(checkAt >= 0, "an existing marker is checked before anything is built");
  assert.ok(writeAt > checkAt, "the marker is written only after that check");

  assert.equal(releaseScript.split("Remove-ReleaseLock").length - 1, 1, "the marker is removed in exactly one place");
  const lastFinally = releaseScript.lastIndexOf("finally {");
  assert.match(
    releaseScript.slice(lastFinally),
    /Remove-ReleaseLock -Desktop \$desktop/,
    "that one place is the finally block every exit path passes",
  );

  const ignore = fs.readFileSync(path.join(desktop, ".gitignore"), "utf8");
  assert.match(ignore, /^\.release\.lock$/m, "a marker left by a killed build is not committed");
});
