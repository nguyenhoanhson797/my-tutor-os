/**
 * Fixed local addresses and the environment the monolith services receive.
 *
 * The desktop app runs its own copy of the stack on ports that the monolith's developer stack
 * (Compose PostgreSQL 55432, Redis 56379, API 58000, web 53000, Mailpit 58025 and 51025) never
 * uses, and against its own database, `mytutoros_desktop`. The product database `my_tutor_os` and
 * the platform.env file of the repository are never read. Every child process receives an
 * explicit environment built here, so a PLATFORM_* value exported in the user's shell cannot leak
 * into the desktop stack.
 */

const path = require("node:path");

const PORTS = Object.freeze({
  web: 47010,
  api: 47011,
  postgres: 47432,
  mailSmtp: 47025,
  mailHttp: 47026,
});

/** Ports the developer stack and the legacy desktop use. The desktop must never bind them. */
const RESERVED_PORTS = Object.freeze([53000, 58000, 55432, 56379, 58025, 51025, 59000, 59001, 53310, 3010, 8011, 8002]);

const DATABASE = Object.freeze({ name: "mytutoros_desktop", user: "mtos", forbidden: "my_tutor_os" });

const WEB_URL = `http://127.0.0.1:${PORTS.web}`;
const API_URL = `http://127.0.0.1:${PORTS.api}`;
const MAIL_URL = `http://127.0.0.1:${PORTS.mailHttp}`;

const READY = Object.freeze({
  // The API answers 401 when nobody is signed in: that is a live service.
  api: `${API_URL}/api/v1/agent/status`,
  web: `${WEB_URL}/signin`,
});

/**
 * A home's own port set (item 463), with any missing key falling back to the fixed defaults.
 * The defaults stay the default profile's ports; an isolated profile's home records its own set.
 */
function assignedPorts(ports = {}) {
  const pick = (value, fallback) => {
    const port = Number(value);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
  };
  return {
    web: pick(ports.web, PORTS.web),
    api: pick(ports.api, PORTS.api),
    mailSmtp: pick(ports.mailSmtp, PORTS.mailSmtp),
    mailHttp: pick(ports.mailHttp, PORTS.mailHttp),
    postgres: pick(ports.postgres, PORTS.postgres),
  };
}

function urlsForPorts(ports = {}) {
  const assigned = assignedPorts(ports);
  return {
    webUrl: `http://127.0.0.1:${assigned.web}`,
    apiUrl: `http://127.0.0.1:${assigned.api}`,
    mailUrl: `http://127.0.0.1:${assigned.mailHttp}`,
  };
}

function readyForPorts(ports = {}) {
  const urls = urlsForPorts(ports);
  return {
    api: `${urls.apiUrl}/api/v1/agent/status`,
    web: `${urls.webUrl}/signin`,
  };
}

/** The variables a child process inherits from Windows. Nothing else from the parent is passed on. */
const INHERITED = Object.freeze([
  "SYSTEMROOT",
  "WINDIR",
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
  "COMPUTERNAME",
  "PROGRAMDATA",
  "PROCESSOR_ARCHITECTURE",
]);

function cleanBaseEnv(source = process.env) {
  const env = {};
  for (const name of INHERITED) {
    if (source[name] !== undefined) env[name] = source[name];
  }
  return env;
}

function databaseUrl(password, port = PORTS.postgres) {
  return `postgresql+psycopg://${DATABASE.user}:${password}@127.0.0.1:${port}/${DATABASE.name}`;
}

const MAIL_RELAY_CONFIG = path.join(__dirname, "..", "config", "mail-relay.json");

/**
 * The signed mail relay a release can ship with, from config/mail-relay.json
 * (`{"relayUrl": "https://…" }`). The URL is public, like the update feed; no
 * secret ever goes into the installer. Absent, malformed or non-https: the
 * loopback Mailpit sink stays in charge. Tests pass a path explicitly.
 */
function mailRelayUrl(configPath = MAIL_RELAY_CONFIG) {
  try {
    const fs = require("node:fs");
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const url = String(parsed.relayUrl || "").trim();
    return url.startsWith("https://") ? url : "";
  } catch {
    return "";
  }
}

/**
 * The PLATFORM_* values the API and the worker read. Paths point into the desktop home; the
 * secrets come from the home's encrypted secret store, never from the repository.
 *
 * `googleClientId` is public and comes from the build's runtime manifest (see prepare-runtime),
 * so a build without one simply has no Google sign-in.
 */
function platformEnv(
  home,
  secrets,
  { googleClientId = "", mailRelayUrl: relayUrl, postgresPort = PORTS.postgres, ports } = {}
) {
  const state = path.join(home, "state");
  const relay = relayUrl !== undefined ? relayUrl : mailRelayUrl();
  const assigned = assignedPorts(ports || {});
  const webUrl = urlsForPorts(assigned).webUrl;
  const effectivePostgresPort = ports && ports.postgres ? assigned.postgres : postgresPort;
  return {
    // The Python children resolve runtime data from this, not from their working directory. Their
    // cwd is the staged app-src, which a runtime update replaces; the home is what must survive it.
    MYTUTOROS_HOME: home,
    PLATFORM_PROFILE: "local",
    PLATFORM_ENVIRONMENT: "local",
    // A fresh install opens as the machine's local owner, with no sign-in wall. The API refuses
    // this outside PLATFORM_PROFILE=local and loopback-only frontend origins, both set below.
    MYTUTOROS_DESKTOP_LOCAL_AUTH: "1",
    // The per-install secret the shell presents for the local-owner session.
    // Absent (older store), the API refuses the flag at startup (fail closed).
    ...(secrets.desktopLocalSecret
      ? { MYTUTOROS_DESKTOP_LOCAL_SECRET: secrets.desktopLocalSecret }
      : {}),
    PLATFORM_DATABASE_URL: databaseUrl(secrets.postgresPassword, effectivePostgresPort),
    PLATFORM_FRONTEND_ORIGINS: `${webUrl},http://localhost:${assigned.web}`,
    PLATFORM_INSECURE_LOOPBACK_COOKIES: "true",
    PLATFORM_PUBLIC_BASE_URL: webUrl,
    PLATFORM_SIGNUP_CHALLENGE: "off",
    // Seals the Google OAuth state cookie; generated per install, never shipped.
    PLATFORM_SIGNING_KEY: secrets.signingKey,
    ...(googleClientId ? { PLATFORM_GOOGLE_CLIENT_ID: googleClientId } : {}),
    PLATFORM_SMTP_HOST: "127.0.0.1",
    PLATFORM_SMTP_PORT: String(assigned.mailSmtp),
    PLATFORM_SMTP_FROM: "no-reply@localhost",
    // A shipped relay URL selects the signed HTTPS relay for identity mail; the
    // API registers this install on first send. SMTP stays configured so
    // removing the URL (or the file) returns verification mail to Mailpit.
    ...(relay ? { PLATFORM_MAIL_RELAY_URL: relay } : {}),
    PLATFORM_DELETION_LEDGER_PATH: path.join(state, "deletion-ledger.jsonl"),
    PLATFORM_STAGED_OBJECTS_PATH: path.join(state, "staged-objects.jsonl"),
    PLATFORM_AGENT_STATE_ROOT: path.join(state, "upstream"),
    PLATFORM_BACKUP_ROOT: path.join(home, "backups"),
    // Uploads land in the home, not an object store: the local profile has none, and the API
    // refuses to boot when storage is local without the directory below.
    PLATFORM_ASSET_STORAGE: "local",
    PLATFORM_ASSET_LOCAL_DIR: path.join(home, "assets"),
    PLATFORM_MAINTENANCE: "false",
    PLATFORM_AGENT_ENABLED: "true",
    // The own-account backends (claude/codex/antigravity/opencode detection and the
    // tutor backend choice) are a local-profile feature: the machine is the learner's
    // own. Shared/cloud deployments keep the route dark; this file is the desktop
    // local profile, so it is on here. The web bundle must also be built with
    // NEXT_PUBLIC_AGENT_BACKENDS_SETTINGS=true for the section to mount.
    PLATFORM_AGENT_BACKENDS_ENABLED: "true",
    // The activity drawer's history API (item 79/521; the routes answer 404 unless this
    // is on). A local-profile feature like the backends above: shared/cloud deployments
    // keep the default (off) and stay dark.
    PLATFORM_AGENT_ACTIVITY_ENABLED: "true",
    // The modes and sub-agents surface of AI & Models (per-mode models, the default
    // binding and the agent list) is another local-profile feature: its API routes
    // answer 404 unless this is exactly "true", and the page then draws the
    // "not available on this deployment" callout. The desktop runs the whole stack
    // on the owner's machine, so it is on here; the cloud profiles keep the default.
    // It is not only a settings flag: with it on, a turn starts from the run catalog
    // (seeded from a saved tutor profile) instead of the legacy saved-profile path.
    PLATFORM_AGENT_AGENT_SETTINGS_ENABLED: "true",
    PLATFORM_AGENT_KEY_ENCRYPTION_KEY: secrets.agentKeyEncryptionKey,
  };
}

/** Environment for a Python child (API, worker, migrations): no user site packages, UTF-8 output. */
function pythonEnv(extra) {
  return {
    ...cleanBaseEnv(),
    PYTHONNOUSERSITE: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    ...extra,
  };
}

module.exports = {
  API_URL,
  DATABASE,
  INHERITED,
  MAIL_URL,
  PORTS,
  READY,
  RESERVED_PORTS,
  WEB_URL,
  assignedPorts,
  cleanBaseEnv,
  databaseUrl,
  mailRelayUrl,
  platformEnv,
  pythonEnv,
  readyForPorts,
  urlsForPorts,
};
