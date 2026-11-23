/**
 * Sign-in settings for the desktop app: SMTP for verification mail and a Google OAuth client.
 *
 * The values are stored per user in `signin.json` beside the app settings. The SMTP password and
 * the Google client secret are encrypted with Electron's safeStorage (DPAPI on Windows) when it
 * is available, so they are never written as plain text on a normal machine. Everything else is
 * ordinary configuration.
 *
 * The API is not restarted with a rewritten dotenv file: these values are injected as environment
 * variables when the device runtime starts, so a passphrase-locked home keeps its encrypted config
 * untouched.
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_PORT = 587;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function port(value) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 65536 ? parsed : DEFAULT_PORT;
}

function file(userData) {
  return path.join(userData, "signin.json");
}

/** A secret is stored as `{ enc: "safe" | "plain", value }`. Empty means "not set". */
function sealSecret(value, box) {
  const plain = text(value);
  if (!plain) return null;
  if (box && box.available()) {
    try {
      return { enc: "safe", value: box.encrypt(plain) };
    } catch {
      // Fall through to plain storage rather than losing a credential the user typed.
    }
  }
  return { enc: "plain", value: plain };
}

function openSecret(entry, box) {
  if (!entry || typeof entry.value !== "string" || !entry.value) return "";
  if (entry.enc !== "safe") return entry.value;
  if (!box || !box.available()) return "";
  try {
    return box.decrypt(entry.value);
  } catch {
    return "";
  }
}

function normalize(raw) {
  const smtp = raw && typeof raw === "object" && raw.smtp ? raw.smtp : {};
  const google = raw && typeof raw === "object" && raw.google ? raw.google : {};
  return {
    verifyEmail: Boolean(raw && raw.verifyEmail),
    promptDismissed: Boolean(raw && raw.promptDismissed),
    smtp: {
      host: text(smtp.host),
      port: port(smtp.port),
      username: text(smtp.username),
      from: text(smtp.from),
      password: smtp.password && typeof smtp.password === "object" ? smtp.password : null,
    },
    google: {
      clientId: text(google.clientId),
      clientSecret: google.clientSecret && typeof google.clientSecret === "object" ? google.clientSecret : null,
    },
  };
}

/** Read the stored settings. A missing or unreadable file is the unconfigured default. */
function load(userData, box) {
  let raw = null;
  try {
    // A hand-edited file on Windows may carry a BOM; JSON.parse would refuse it.
    const contents = fs.readFileSync(file(userData), "utf8").replace(/^\uFEFF/, "");
    raw = JSON.parse(contents);
  } catch {
    raw = null;
  }
  const normalized = normalize(raw);
  return {
    verifyEmail: normalized.verifyEmail,
    promptDismissed: normalized.promptDismissed,
    smtp: {
      host: normalized.smtp.host,
      port: normalized.smtp.port,
      username: normalized.smtp.username,
      from: normalized.smtp.from,
      password: openSecret(normalized.smtp.password, box),
    },
    google: {
      clientId: normalized.google.clientId,
      clientSecret: openSecret(normalized.google.clientSecret, box),
    },
  };
}

/**
 * Write settings. An empty password or secret keeps the stored one, so the form can leave the
 * fields blank and still save the rest.
 */
function save(userData, input, box) {
  const previous = load(userData, box);
  const raw = {
    verifyEmail: Boolean(input && input.verifyEmail),
    promptDismissed: Boolean(input && input.promptDismissed),
    smtp: {
      host: text(input && input.smtp && input.smtp.host),
      port: port(input && input.smtp && input.smtp.port),
      username: text(input && input.smtp && input.smtp.username),
      from: text(input && input.smtp && input.smtp.from),
      password: sealSecret(text(input && input.smtp && input.smtp.password) || previous.smtp.password, box),
    },
    google: {
      clientId: text(input && input.google && input.google.clientId),
      clientSecret: sealSecret(
        text(input && input.google && input.google.clientSecret) || previous.google.clientSecret,
        box,
      ),
    },
  };
  fs.mkdirSync(path.dirname(file(userData)), { recursive: true });
  fs.writeFileSync(file(userData), `${JSON.stringify(raw, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  return load(userData, box);
}

function googleReady(settings) {
  return Boolean(settings && settings.google.clientId && settings.google.clientSecret);
}

function smtpReady(settings) {
  return Boolean(settings && settings.smtp.host);
}

function configured(settings) {
  return googleReady(settings) || (smtpReady(settings) && settings.verifyEmail);
}

/** The masked shape the settings window sees: secrets are reported, never returned. */
function view(settings, { safeStorage = true } = {}) {
  const smtpOn = smtpReady(settings);
  const googleOn = googleReady(settings);
  const warnings = [];
  if (settings.verifyEmail && !smtpOn) {
    warnings.push("Email verification is on but no SMTP server is set, so new accounts cannot verify.");
  }
  if (smtpOn && !settings.verifyEmail) {
    warnings.push("An SMTP server is set but email verification is off, so new local accounts are verified at sign-up.");
  }
  if (settings.google.clientId && !settings.google.clientSecret) {
    warnings.push("The Google client ID has no client secret, so Continue with Google stays hidden.");
  }
  if (settings.smtp.password && !safeStorage) {
    warnings.push("The operating system secret store is unavailable; the SMTP password is stored with file permissions only.");
  }
  return {
    verifyEmail: settings.verifyEmail,
    promptDismissed: settings.promptDismissed,
    smtp: {
      host: settings.smtp.host,
      port: settings.smtp.port,
      username: settings.smtp.username,
      from: settings.smtp.from,
      hasPassword: Boolean(settings.smtp.password),
    },
    google: {
      clientId: settings.google.clientId,
      hasSecret: Boolean(settings.google.clientSecret),
    },
    smtpReady: smtpOn,
    googleReady: googleOn,
    configured: configured(settings),
    warnings,
  };
}

/**
 * The environment overrides the API needs. AUTO_VERIFY_SIGNUPS stays on unless the user asked for
 * real verification mail and an SMTP server is configured.
 */
function envFor(settings) {
  if (!settings) return {};
  const env = {};
  const smtpOn = smtpReady(settings);
  if (smtpOn) {
    env.SMTP_HOST = settings.smtp.host;
    env.SMTP_PORT = String(settings.smtp.port);
    if (settings.smtp.username) env.SMTP_USERNAME = settings.smtp.username;
    if (settings.smtp.password) env.SMTP_PASSWORD = settings.smtp.password;
    env.SMTP_FROM = settings.smtp.from || settings.smtp.username || "no-reply@localhost";
  }
  env.AUTO_VERIFY_SIGNUPS = smtpOn && settings.verifyEmail ? "false" : "true";
  if (googleReady(settings)) {
    env.GOOGLE_CLIENT_ID = settings.google.clientId;
    env.GOOGLE_CLIENT_SECRET = settings.google.clientSecret;
  }
  return env;
}

module.exports = {
  DEFAULT_PORT,
  configured,
  envFor,
  file,
  googleReady,
  load,
  save,
  smtpReady,
  view,
};
