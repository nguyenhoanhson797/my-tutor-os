const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  CARD_PHASES,
  PHASES,
  cardBounds,
  clampPercent,
  createState,
  formatBytes,
  formatSpeed,
  formatStatus,
  reduce,
  releasesPageUrl,
  windowEnabled,
} = require("../src/update-state");

const AVAILABLE = { type: "update-available", version: "0.0.10", size: 200040343 };

function checkedIn(now = 1000) {
  return reduce(createState(), { type: "check-started" }, now);
}

function available(now = 2000) {
  return reduce(checkedIn(), AVAILABLE, now);
}

function downloading(now = 3000) {
  return reduce(reduce(available(), { type: "download-started" }, now), {
    type: "download-progress",
    percent: 42.5,
    transferred: 85000000,
    total: 200040343,
    bytesPerSecond: 3.2e6,
  }, now + 1000);
}

function verifying(now = 5000) {
  return reduce(downloading(), { type: "download-complete" }, now);
}

function ready(now = 6000) {
  return reduce(verifying(), { type: "update-verified", version: "0.0.10" }, now);
}

function installing(now = 7000) {
  return reduce(ready(), { type: "install-started" }, now);
}

test("the happy path walks idle, checking, available, downloading, verifying, ready, installing", () => {
  let state = createState();
  assert.equal(state.phase, PHASES.IDLE);
  state = reduce(state, { type: "check-started" }, 1000);
  assert.equal(state.phase, PHASES.CHECKING);
  state = reduce(state, AVAILABLE, 2000);
  assert.equal(state.phase, PHASES.AVAILABLE);
  assert.equal(state.version, "0.0.10");
  assert.equal(state.size, 200040343);
  state = reduce(state, { type: "download-started" }, 3000);
  assert.equal(state.phase, PHASES.DOWNLOADING);
  state = reduce(state, {
    type: "download-progress",
    percent: 42.5,
    transferred: 85_000_000,
    total: 200_040_343,
    bytesPerSecond: 3.2e6,
  }, 4000);
  assert.equal(state.phase, PHASES.DOWNLOADING);
  assert.equal(state.percent, 42.5);
  assert.equal(state.transferred, 85_000_000);
  state = reduce(state, { type: "download-complete" }, 5000);
  assert.equal(state.phase, PHASES.VERIFYING);
  assert.equal(state.percent, 100);
  state = reduce(state, { type: "update-verified", version: "0.0.10" }, 6000);
  assert.equal(state.phase, PHASES.READY);
  state = reduce(state, { type: "install-started" }, 7000);
  assert.equal(state.phase, PHASES.INSTALLING);
});

test("verification cannot be skipped: only update-verified reaches ready", () => {
  assert.equal(reduce(available(), { type: "update-verified", version: "0.0.10" }).phase, PHASES.AVAILABLE);
  assert.equal(reduce(available(), { type: "download-complete" }).phase, PHASES.AVAILABLE);
  assert.equal(reduce(downloading(), { type: "install-started" }).phase, PHASES.DOWNLOADING);
  const fromVerifying = reduce(verifying(), { type: "update-verified", version: "0.0.10" });
  assert.equal(fromVerifying.phase, PHASES.READY);
  assert.ok(fromVerifying.percent === 100);
});

test("check-started never interrupts an update in flight", () => {
  for (const state of [downloading(), verifying(), ready(), installing()]) {
    assert.equal(reduce(state, { type: "check-started" }, 9000), state);
  }
});

test("download-started only starts from available", () => {
  for (const state of [createState(), checkedIn(), ready(), installing()]) {
    if (state.phase === PHASES.AVAILABLE) continue;
    assert.equal(reduce(state, { type: "download-started" }), state);
  }
  assert.equal(reduce(available(), { type: "download-started" }).phase, PHASES.DOWNLOADING);
});

test("install-started only starts from ready", () => {
  assert.equal(reduce(available(), { type: "install-started" }).phase, PHASES.AVAILABLE);
  assert.equal(reduce(downloading(), { type: "install-started" }).phase, PHASES.DOWNLOADING);
  assert.equal(reduce(ready(), { type: "install-started" }).phase, PHASES.INSTALLING);
});

test("a failed check settles to failed with the honest category copy", () => {
  const failed = reduce(checkedIn(), {
    type: "download-failed",
    kind: "no-release",
    message: "The release feed has no published release yet.",
  });
  assert.equal(failed.phase, PHASES.FAILED);
  const status = formatStatus(failed);
  assert.match(status.detail, /no published release yet/);
  assert.match(status.detail, /Nothing on this computer was changed/);
  assert.equal(status.primary.id, "retry");
  assert.equal(status.secondary.id, "logs");
});

test("a failed download settles to failed", () => {
  const failed = reduce(downloading(), { type: "download-failed", kind: "failed" });
  assert.equal(failed.phase, PHASES.FAILED);
  assert.match(formatStatus(failed).detail, /did not give a usable update/);
});

test("install-failed only applies while installing", () => {
  const failed = reduce(installing(), { type: "install-failed", message: "stop refused" });
  assert.equal(failed.phase, PHASES.FAILED);
  assert.equal(failed.errorKind, "install");
  assert.equal(reduce(ready(), { type: "install-failed" }).phase, PHASES.READY);
});

test("unknown events are ignored", () => {
  const state = downloading();
  assert.equal(reduce(state, { type: "something-else" }), state);
  assert.equal(reduce(state, {}), state);
});

test("Later is per version and per session: it hides that version and a new version invites again", () => {
  let state = available();
  assert.equal(state.cardVisible, true);
  state = reduce(state, { type: "user-later" });
  assert.equal(state.dismissedVersion, "0.0.10");
  assert.equal(state.cardVisible, false);
  // The next automatic check finds the same version: still dismissed this session.
  state = reduce(state, { type: "check-started" }, 3000);
  state = reduce(state, AVAILABLE, 4000);
  assert.equal(state.cardVisible, false);
  // A new release is a new invitation.
  state = reduce(state, { type: "update-available", version: "0.0.11", size: 1 }, 5000);
  assert.equal(state.cardVisible, true);
  // And tray/menu can always reopen the same version's card.
  state = reduce(state, { type: "user-later" });
  state = reduce(state, { type: "show-card" });
  assert.equal(state.phase, PHASES.AVAILABLE);
  assert.equal(state.cardVisible, true);
});

test("hide-card during a download hides the card, never the download", () => {
  let state = downloading();
  state = reduce(state, { type: "hide-card" });
  assert.equal(state.phase, PHASES.DOWNLOADING);
  assert.equal(state.cardVisible, false);
  state = reduce(state, {
    type: "download-progress",
    percent: 80,
    transferred: 160_000_000,
    total: 200_040_343,
    bytesPerSecond: 3.0e6,
  });
  assert.equal(state.percent, 80);
});

test("show-card does nothing while idle or checking", () => {
  assert.equal(reduce(createState(), { type: "show-card" }).cardVisible, false);
  assert.equal(reduce(checkedIn(), { type: "show-card" }).cardVisible, false);
});

test("auto no-update goes back to idle silently; a manual check shows up-to-date", () => {
  const auto = reduce(verifying(), { type: "no-update", manual: false });
  assert.equal(auto.phase, PHASES.IDLE);
  assert.equal(auto.cardVisible, false);
  const manual = reduce(checkedIn(), { type: "no-update", manual: true });
  assert.equal(manual.phase, PHASES.UP_TO_DATE);
  assert.equal(manual.cardVisible, true);
  assert.match(formatStatus(manual).title, /up to date/);
  assert.match(formatStatus(manual, Date.now(), { appVersion: "0.0.11" }).detail, /MyTutorOS 0\.0\.11 — checked just now/);
});

test("no update state disables the app window", () => {
  for (const phase of Object.values(PHASES)) {
    assert.equal(windowEnabled(phase), true, `${phase} must not disable the window`);
  }
  assert.deepEqual(
    Object.values(PHASES).sort(),
    [
      "available",
      "checking",
      "downloading",
      "failed",
      "idle",
      "installing",
      "ready",
      "up-to-date",
      "verifying",
    ],
    "the nine documented states are the whole set",
  );
  assert.ok(!CARD_PHASES.has(PHASES.IDLE));
  assert.ok(!CARD_PHASES.has(PHASES.CHECKING));
});

test("verifying does not look hung: it says still checking after a few seconds", () => {
  const state = verifying(5000);
  const early = formatStatus(state, 5000 + 1500);
  assert.match(early.detail, /Verifying the SHA-512/);
  assert.doesNotMatch(early.detail, /Still checking/);
  const late = formatStatus(state, 5000 + 6000);
  assert.match(late.detail, /Still checking/);
  assert.match(late.detail, /6s/);
});

test("installing counts the seconds local services take to stop", () => {
  const state = installing(1000);
  assert.match(formatStatus(state, 1000 + 23_000).detail, /Stopping local services — 23s/);
  assert.match(formatStatus(state, 1000 + 65_000).detail, /65s/);
});

test("the ready copy never promises a silent restart through SmartScreen", () => {
  const status = formatStatus(ready());
  assert.match(status.detail, /Windows may ask you to allow the installer/);
  assert.match(status.detail, /SmartScreen/);
  assert.match(status.detail, /reopen MyTutorOS from the Start menu/);
});

test("the restart action exists only in ready", () => {
  const phases = [createState(), checkedIn(), available(), downloading(), verifying(), ready(), installing(), reduce(checkedIn(), { type: "download-failed", kind: "failed" }), reduce(checkedIn(), { type: "no-update", manual: true })];
  for (const state of phases) {
    const primary = formatStatus(state).primary;
    if (state.phase === PHASES.READY) {
      assert.equal(primary.id, "restart");
    } else {
      assert.notEqual(primary && primary.id, "restart", `${state.phase} must not offer restart`);
    }
  }
});

test("download progress is honest: real bytes, real speed, clamped percent", () => {
  const state = reduce(downloading(), {
    type: "download-progress",
    percent: 140,
    transferred: 200_040_343,
    total: 200_040_343,
    bytesPerSecond: null,
  });
  assert.equal(state.percent, 100);
  const status = formatStatus(state);
  assert.match(status.detail, /191 MB of 191 MB/);
  assert.doesNotMatch(status.detail, /\/s/);
  assert.equal(clampPercent(Number.NaN), null);
  assert.equal(clampPercent(-5), 0);
});

test("What's new is a link to the public release page, offered only while an update is available", () => {
  const availableStatus = formatStatus(available());
  assert.equal(availableStatus.link.id, "release-page");
  assert.match(availableStatus.link.label, /What's new/);
  // Two buttons at most; the release page is a link, not a third button.
  assert.equal(availableStatus.primary.id, "download");
  assert.equal(availableStatus.secondary.id, "dismiss");
  for (const state of [checkedIn(), downloading(), verifying(), ready(), installing(), reduce(checkedIn(), { type: "download-failed", kind: "failed" }), reduce(checkedIn(), { type: "no-update", manual: true })]) {
    assert.equal(formatStatus(state).link, null, `${state.phase} must not link elsewhere`);
  }
  assert.equal(releasesPageUrl("https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/latest/download/"), "https://github.com/nguyenhoanhson797/my-tutor-os-releases/releases/");
  assert.equal(releasesPageUrl("http://127.0.0.1:47090/"), "");
  assert.equal(releasesPageUrl(""), "");
});

test("the card stays inside the display even when the window is larger or half off it", () => {
  const area = { x: 0, y: 0, width: 1216, height: 649 };
  const normal = cardBounds({ windowBounds: { x: 0, y: 0, width: 1216, height: 649 }, workArea: area });
  assert.equal(normal.x + normal.width, area.width - 12); // 12 px from the right edge
  assert.equal(normal.y + normal.height, area.height - 12);
  assert.ok(normal.x >= 8 && normal.y >= 8);
  // The sandbox case: a window wider and taller than the screen.
  const oversized = cardBounds({ windowBounds: { x: 0, y: 0, width: 1428, height: 800 }, workArea: area });
  assert.ok(oversized.x + oversized.width <= area.width - 8, "card must not cross the right edge");
  assert.ok(oversized.y + oversized.height <= area.height - 8, "card must not cross the bottom edge");
  // Half off the left/top edge.
  const offscreen = cardBounds({ windowBounds: { x: -300, y: -200, width: 600, height: 400 }, workArea: area });
  assert.ok(offscreen.x >= 8 && offscreen.y >= 8);
  assert.equal(offscreen.width, 396);
  assert.equal(offscreen.height, 216);
});

test("byte and speed labels stay human and never invent an ETA", () => {
  assert.equal(formatBytes(200_040_343), "191 MB");
  assert.equal(formatBytes(2 * 1024 * 1024 * 1024), "2.0 GB");
  assert.equal(formatSpeed(3.2e6), "3.1 MB/s");
  assert.equal(formatSpeed(900 * 1024), "900 KB/s");
  assert.equal(formatSpeed(null), "");
});
