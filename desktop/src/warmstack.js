/**
 * The warm stack between launches.
 *
 * The local services (PostgreSQL, the API, the worker, the web server and the mail inbox) write
 * their output to files and are started detached. When the window closes the app exits but leaves
 * them running; the next launch adopts the services that still answer instead of starting them
 * again. That is what takes a start from tens of seconds to a few.
 *
 * The state file records the process ids and the build that started them. A file that does not
 * match this build is not adopted: an update must run the new code, never the old processes. Every
 * adopted service is checked by its port/an endpoint before it is trusted, so a crashed service is
 * replaced instead of being reported as running.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCHEMA = 1;

/** Approximate boot time; a state file from before a reboot must never kill today's reused pids. */
function bootTime() {
  return Math.round(Date.now() - os.uptime() * 1000);
}

function stateFile(home) {
  return path.join(path.resolve(home), "state", "stack-state.json");
}

/** The saved state, or null when there is none or it is unreadable. Never throws. */
function read(home) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(home), "utf8"));
    if (!parsed || parsed.schema !== SCHEMA || typeof parsed.pids !== "object" || parsed.pids === null) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Write atomically: a crash mid-write leaves the previous file, never half of a new one. */
function write(home, state) {
  const target = stateFile(home);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp`;
  fs.writeFileSync(
    temporary,
    `${JSON.stringify({ schema: SCHEMA, writtenAt: new Date().toISOString(), bootTime: bootTime(), ...state }, null, 2)}\n`,
    "utf8",
  );
  fs.renameSync(temporary, target);
}

function clear(home) {
  try {
    fs.rmSync(stateFile(home), { force: true });
  } catch {
    // A state file that cannot be removed is harmless: every service is health-checked anyway.
  }
}

/** True while a process with this id exists. EPERM means it exists but is not ours to signal. */
function alive(pid) {
  const value = Number(pid);
  if (!Number.isInteger(value) || value <= 0) return false;
  try {
    process.kill(value, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

/**
 * Whether the saved services were started by this build of the app. PostgreSQL and the mail inbox
 * may be older but harmless (they carry no app code); the web app, API and worker must match, or an
 * update would keep serving the previous version.
 */
function sameBuild(state, { version = "", runtimeRoot = "" } = {}) {
  if (!state) return false;
  const stateRoot = String(state.runtimeRoot || "").trim();
  const wantedRoot = String(runtimeRoot || "").trim();
  if (stateRoot && wantedRoot && path.resolve(stateRoot) !== path.resolve(wantedRoot)) return false;
  if (state.version && version && String(state.version) !== String(version)) return false;
  return true;
}

/** False for a state file written before the last reboot; its pids belong to other processes now. */
function sameBoot(state) {
  const saved = Number(state && state.bootTime);
  if (!Number.isFinite(saved) || saved <= 0) return false;
  return Math.abs(saved - bootTime()) < 60000;
}

module.exports = { SCHEMA, alive, bootTime, clear, read, sameBoot, sameBuild, stateFile, write };
