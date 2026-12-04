/**
 * The update UI state machine. Pure: no electron, no timers, no IPC.
 *
 * One reducer feeds every surface (tray, taskbar, window title, menu, card).
 * The verification rules stay electron-updater's: only the `update-verified`
 * event - emitted from its `update-downloaded` handler, which fires after its
 * own SHA-512 check - reaches `ready`. Nothing here can shortcut that.
 *
 * "Later" is per version and per session: `dismissedVersion` is in memory and
 * cleared by a new version, so a dismissal invites later but never silences a
 * future release (keep it that way; the PR body states it).
 */

"use strict";

const PHASES = Object.freeze({
  IDLE: "idle",
  CHECKING: "checking",
  AVAILABLE: "available",
  DOWNLOADING: "downloading",
  VERIFYING: "verifying",
  READY: "ready",
  INSTALLING: "installing",
  FAILED: "failed",
  UP_TO_DATE: "up-to-date",
});

/** Phases the update card exists in. idle/checking stay silent. */
const CARD_PHASES = new Set([
  PHASES.AVAILABLE,
  PHASES.DOWNLOADING,
  PHASES.VERIFYING,
  PHASES.READY,
  PHASES.INSTALLING,
  PHASES.FAILED,
  PHASES.UP_TO_DATE,
]);

const ERROR_COPY = Object.freeze({
  "no-release": "The release feed has no published release yet.",
  refused: "The release feed refused the request.",
  failed: "The release feed did not give a usable update.",
  install: "The installer did not start.",
});

function createState() {
  return {
    phase: PHASES.IDLE,
    version: null,
    size: null,
    percent: null,
    transferred: null,
    total: null,
    bytesPerSecond: null,
    since: null,
    errorKind: null,
    errorMessage: null,
    dismissedVersion: null,
    cardVisible: false,
  };
}

function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, number));
}

function reduce(state, event, now = Date.now()) {
  const type = event && event.type;
  switch (type) {
    case "check-started": {
      // A background or manual check never stomps an update that is already in
      // flight; only settled phases may start a new check.
      if (
        [
          PHASES.DOWNLOADING,
          PHASES.VERIFYING,
          PHASES.READY,
          PHASES.INSTALLING,
        ].includes(state.phase)
      ) {
        return state;
      }
      return {
        ...createState(),
        phase: PHASES.CHECKING,
        since: now,
        dismissedVersion: state.dismissedVersion,
      };
    }
    case "update-available": {
      if (
        [PHASES.DOWNLOADING, PHASES.VERIFYING, PHASES.READY, PHASES.INSTALLING].includes(
          state.phase,
        )
      ) {
        return state;
      }
      return {
        ...state,
        phase: PHASES.AVAILABLE,
        version: event.version,
        size: Number.isFinite(Number(event.size)) ? Number(event.size) : null,
        since: now,
        errorKind: null,
        errorMessage: null,
        cardVisible: event.version !== state.dismissedVersion,
      };
    }
    case "no-update": {
      if (event.manual) {
        // Only a manual check gets the "you're up to date" card; auto checks
        // stay silent by design.
        return {
          ...createState(),
          phase: PHASES.UP_TO_DATE,
          version: state.version,
          since: now,
          cardVisible: true,
          dismissedVersion: state.dismissedVersion,
        };
      }
      return {
        ...createState(),
        phase: PHASES.IDLE,
        dismissedVersion: state.dismissedVersion,
      };
    }
    case "download-started": {
      if (state.phase !== PHASES.AVAILABLE) return state;
      return {
        ...state,
        phase: PHASES.DOWNLOADING,
        percent: 0,
        transferred: 0,
        since: now,
        cardVisible: true,
      };
    }
    case "download-progress": {
      if (state.phase !== PHASES.DOWNLOADING) return state;
      return {
        ...state,
        percent: clampPercent(event.percent),
        transferred: Number.isFinite(Number(event.transferred))
          ? Number(event.transferred)
          : state.transferred,
        total: Number.isFinite(Number(event.total)) ? Number(event.total) : state.total,
        bytesPerSecond: Number.isFinite(Number(event.bytesPerSecond))
          ? Number(event.bytesPerSecond)
          : state.bytesPerSecond,
      };
    }
    case "download-complete": {
      // 100% of the bytes are here; electron-updater now checks the published
      // SHA-512 before it emits update-downloaded. Say so instead of freezing.
      if (state.phase !== PHASES.DOWNLOADING) return state;
      return { ...state, phase: PHASES.VERIFYING, percent: 100, since: now };
    }
    case "update-verified": {
      if (
        ![PHASES.DOWNLOADING, PHASES.VERIFYING, PHASES.READY].includes(state.phase)
      ) {
        return state;
      }
      return {
        ...state,
        phase: PHASES.READY,
        version: event.version,
        percent: 100,
        since: now,
        cardVisible: true,
      };
    }
    case "download-failed": {
      if (
        ![PHASES.CHECKING, PHASES.AVAILABLE, PHASES.DOWNLOADING, PHASES.VERIFYING].includes(
          state.phase,
        )
      ) {
        return state;
      }
      return {
        ...state,
        phase: PHASES.FAILED,
        errorKind: event.kind || "failed",
        errorMessage: event.message || "",
        since: now,
        cardVisible: true,
      };
    }
    case "install-started": {
      if (state.phase !== PHASES.READY) return state;
      return { ...state, phase: PHASES.INSTALLING, since: now, cardVisible: true };
    }
    case "install-failed": {
      if (state.phase !== PHASES.INSTALLING) return state;
      return {
        ...state,
        phase: PHASES.FAILED,
        errorKind: "install",
        errorMessage: event.message || "",
        since: now,
        cardVisible: true,
      };
    }
    case "user-later": {
      return {
        ...state,
        dismissedVersion: state.version || state.dismissedVersion,
        cardVisible: false,
      };
    }
    case "show-card": {
      if (!CARD_PHASES.has(state.phase)) return state;
      return { ...state, cardVisible: true };
    }
    case "hide-card": {
      return { ...state, cardVisible: false };
    }
    default:
      return state;
  }
}

/**
 * No update state may disable the app window. The card is an invite, never a
 * gate; this stays true for every phase and the tests enumerate them.
 */
function windowEnabled(_phase) {
  return true;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(0)} MB`;
}

function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  const mb = bytesPerSecond / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

/**
 * Copy and actions for one phase. `now` is passed in so the elapsed/age copy
 * is testable: verifying must say "still checking" after a few seconds
 * instead of a bar that looks hung, and installing must count the seconds the
 * local services take to stop (that gap is what reads as a crash today).
 */
function formatStatus(state, now = Date.now(), context = {}) {
  // Every phase carries the same keys; only phases that offer it point at the release page.
  return { link: null, ...statusFor(state, now, context) };
}

function statusFor(state, now = Date.now(), context = {}) {
  const version = state.version || "";
  const elapsedSeconds = state.since ? Math.max(0, Math.round((now - state.since) / 1000)) : 0;
  switch (state.phase) {
    case PHASES.IDLE:
      return {
        phase: state.phase,
        title: "Updates",
        detail: "Update checks run automatically after launch.",
        progress: "none",
        percent: null,
        primary: null,
        secondary: null,
      };
    case PHASES.CHECKING:
      return {
        phase: state.phase,
        title: "Checking for updates…",
        detail: "Looking at the release feed.",
        progress: "indeterminate",
        percent: null,
        primary: null,
        secondary: null,
      };
    case PHASES.AVAILABLE:
      return {
        phase: state.phase,
        title: `Update available — MyTutorOS ${version}`,
        detail: `${state.size ? `${formatBytes(state.size)} — ` : ""}your data is not touched.`,
        progress: "none",
        percent: null,
        primary: { id: "download", label: "Download update" },
        secondary: { id: "dismiss", label: "Later" },
        link: { id: "release-page", label: "What's new" },
      };
    case PHASES.DOWNLOADING: {
      const speed = formatSpeed(state.bytesPerSecond);
      const progress =
        state.transferred !== null && state.total
          ? `${formatBytes(state.transferred)} of ${formatBytes(state.total)}`
          : "Starting the download…";
      return {
        phase: state.phase,
        title: `Downloading MyTutorOS ${version}`,
        detail: speed ? `${progress} — ${speed}` : progress,
        progress: "determinate",
        percent: state.percent === null ? 0 : state.percent,
        primary: null,
        secondary: { id: "hide", label: "Hide" },
      };
    }
    case PHASES.VERIFYING:
      return {
        phase: state.phase,
        title: "Checking the download…",
        detail:
          elapsedSeconds >= 4
            ? `Still checking — the SHA-512 of the download is being verified (${elapsedSeconds}s).`
            : "Verifying the SHA-512 published for this release.",
        progress: "indeterminate",
        percent: null,
        primary: null,
        secondary: { id: "hide", label: "Hide" },
      };
    case PHASES.READY:
      return {
        phase: state.phase,
        title: `MyTutorOS ${version} is ready`,
        detail:
          "Verified. Restart to finish; your data folder is not changed. Windows may ask you to allow the installer — if SmartScreen blocks the unsigned build, reopen MyTutorOS from the Start menu.",
        progress: "none",
        percent: 100,
        primary: { id: "restart", label: "Restart MyTutorOS" },
        secondary: { id: "dismiss", label: "Later" },
      };
    case PHASES.INSTALLING:
      return {
        phase: state.phase,
        title: "Restarting to install…",
        detail: `Stopping local services — ${elapsedSeconds}s. The app restarts on the new version.`,
        progress: "indeterminate",
        percent: null,
        primary: null,
        secondary: null,
      };
    case PHASES.FAILED: {
      const copy = ERROR_COPY[state.errorKind] || ERROR_COPY.failed;
      return {
        phase: state.phase,
        title: "Update failed",
        detail: `${copy} Nothing on this computer was changed.`,
        progress: "none",
        percent: null,
        primary: { id: "retry", label: "Try again" },
        secondary: { id: "logs", label: "Open logs" },
      };
    }
    case PHASES.UP_TO_DATE:
      return {
        phase: state.phase,
        title: "You're up to date",
        detail: `MyTutorOS ${context.appVersion || version || "this version"} — checked just now.`,
        progress: "none",
        percent: null,
        primary: null,
        secondary: null,
      };
    default:
      return {
        phase: state.phase,
        title: "Updates",
        detail: "",
        progress: "none",
        percent: null,
        primary: null,
        secondary: null,
      };
  }
}

/** The public release page a feed URL points at: `<repo>/releases/latest/download/` -> `/releases/`. */
function releasesPageUrl(feedUrl) {
  const text = String(feedUrl || "").trim();
  const match = /^(https:\/\/[^?#\s]+?)\/releases\/latest\/download\/$/.exec(text);
  return match ? `${match[1]}/releases/` : "";
}

/**
 * Where the card sits: the bottom-right of the app window, but never past the edge of the screen.
 * A window that is larger than the display or half off it must not push the card out of reach
 * (the sandbox displays do exactly that); the clamp keeps it fully visible.
 */
function cardBounds({ windowBounds = null, workArea, width = 396, height = 216, margin = 12 } = {}) {
  const area = workArea || { x: 0, y: 0, width: 1280, height: 800 };
  const anchorRight = windowBounds ? windowBounds.x + windowBounds.width : area.x + area.width;
  const anchorBottom = windowBounds ? windowBounds.y + windowBounds.height : area.y + area.height;
  const minX = area.x + 8;
  const minY = area.y + 8;
  const maxX = area.x + area.width - width - 8;
  const maxY = area.y + area.height - height - 8;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  return {
    x: Math.round(clamp(anchorRight - width - margin, minX, maxX)),
    y: Math.round(clamp(anchorBottom - height - margin, minY, maxY)),
    width,
    height,
  };
}

module.exports = {
  PHASES,
  CARD_PHASES,
  ERROR_COPY,
  cardBounds,
  clampPercent,
  createState,
  formatBytes,
  formatSpeed,
  formatStatus,
  reduce,
  releasesPageUrl,
  windowEnabled,
};
