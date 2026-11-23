/**
 * Service lifecycle for the desktop shell.
 *
 * The shell never shows a terminal: it runs `docker compose` with the home paths, streams
 * progress to the launcher, and waits for the API, Agent and web to answer. The compose
 * file is the same one the self-host profile uses; only the mutable paths differ.
 */

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { composeEnv } = require("./home");

const PROJECT_NAME = "mytutoros-desktop";
const IMAGES = [
  "mytutoros-selfhost/api:local",
  "mytutoros-selfhost/agent:local",
  "mytutoros-selfhost/web:local",
  "mytutoros-selfhost/minio:RELEASE.2025-04-22T22-12-26Z",
];
const READY_URLS = [
  "http://127.0.0.1:8011/api/v1/health",
  "http://127.0.0.1:8002/agent/health",
  "http://127.0.0.1:3010/signin",
];
const WEB_URL = "http://127.0.0.1:3010";

class ServiceError extends Error {}

function resolveComposeFile({ resourcesPath = process.resourcesPath, here = __dirname } = {}) {
  const candidates = [
    process.env.MYTUTOROS_COMPOSE,
    path.resolve(here, "..", "..", "deploy", "selfhost", "compose.yaml"),
    resourcesPath ? path.join(resourcesPath, "deploy", "selfhost", "compose.yaml") : null,
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new ServiceError("deploy/selfhost/compose.yaml was not found; set MYTUTOROS_COMPOSE");
}

function dockerStatus() {
  const result = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 8000,
  });
  if (result.error) {
    return { available: false, detail: "Docker is not installed or not on PATH." };
  }
  if (result.status !== 0) {
    return { available: false, detail: "Docker is installed but its engine is not running." };
  }
  return { available: true, detail: String(result.stdout || "").trim() };
}

function imagesPresent(tags = IMAGES) {
  const result = spawnSync("docker", ["image", "inspect", ...tags], {
    encoding: "utf8",
    windowsHide: true,
    stdio: "ignore",
    timeout: 15000,
  });
  return !result.error && result.status === 0;
}

function composeArgs(composeFile, envFile, args) {
  return ["compose", "-f", composeFile, "--project-name", PROJECT_NAME, "--env-file", envFile, ...args];
}

function runCompose(composeFile, home, args, { configDir, secretsDir, onLine, timeoutMs = 900000 } = {}) {
  return new Promise((resolve, reject) => {
    const envPaths = { configDir, secretsDir };
    const env = { ...process.env, ...composeEnv(home, composeFile, envPaths) };
    const envFile = env.MYTUTOROS_ENV_FILE;
    const child = spawn("docker", composeArgs(composeFile, envFile, args), {
      env,
      windowsHide: true,
      cwd: path.dirname(composeFile),
    });

    let output = "";
    let finished = false;
    const emit = chunk => {
      const text = chunk.toString();
      output += text;
      for (const line of text.split(/\r?\n/)) {
        if (line.trim() && onLine) onLine(line);
      }
    };
    child.stdout?.on("data", emit);
    child.stderr?.on("data", emit);
    child.on("error", error => {
      if (finished) return;
      finished = true;
      reject(new ServiceError(`cannot start docker: ${error.message}`));
    });
    child.on("close", code => {
      if (finished) return;
      finished = true;
      resolve({ code: code ?? 1, output });
    });

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill();
      reject(new ServiceError(`docker compose did not finish within ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    timer.unref?.();
  });
}

async function waitForReady({
  urls = READY_URLS,
  timeoutMs = 300000,
  intervalMs = 2000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const answers = await Promise.all(
      urls.map(async url => {
        try {
          const response = await fetchImpl(url, { signal: AbortSignal.timeout(2500) });
          return response.ok;
        } catch {
          return false;
        }
      }),
    );
    if (answers.every(Boolean)) return true;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return false;
}

async function up(home, { composeFile, configDir, secretsDir, onLine, build = false } = {}) {
  const file = composeFile || resolveComposeFile();
  const docker = dockerStatus();
  if (!docker.available) throw new ServiceError(docker.detail);
  if (!build && !imagesPresent()) {
    throw new ServiceError(
      "The runtime images are not installed. Run `deploy/selfhost` once to build them, or enable the build step.",
    );
  }
  const args = ["up", "-d", "--remove-orphans", ...(build ? ["--build"] : [])];
  const result = await runCompose(file, home, args, { configDir, secretsDir, onLine });
  if (result.code !== 0) throw new ServiceError("docker compose up failed; see the log below.");
  if (!(await waitForReady())) throw new ServiceError("the services did not become ready within 300 s.");
  return { file, webUrl: WEB_URL };
}

async function down(home, { composeFile, configDir, secretsDir, onLine } = {}) {
  const file = composeFile || resolveComposeFile();
  const result = await runCompose(file, home, ["down", "--remove-orphans"], { configDir, secretsDir, onLine });
  return result.code === 0;
}

module.exports = {
  IMAGES,
  PROJECT_NAME,
  READY_URLS,
  ServiceError,
  WEB_URL,
  composeEnv,
  dockerStatus,
  down,
  imagesPresent,
  resolveComposeFile,
  runCompose,
  up,
  waitForReady,
};
