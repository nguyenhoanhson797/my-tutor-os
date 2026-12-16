/**
 * Creating the desktop database must survive a busy Windows PC.
 *
 * PostgreSQL starts, but a later connection can fail while it forks a backend: Windows answers
 * WSAEWOULDBLOCK ("A non-blocking socket operation could not be completed immediately") when the
 * machine is short of memory or an antivirus hooks sockets. That is a moment, not a verdict. So the
 * create step is retried with a growing pause, one attempt at a time, inside a long overall
 * deadline, and PostgreSQL is left running between attempts. Only the final failure is reported,
 * in plain words, with the log to open.
 *
 * Nothing here handles the database password: the helper reports a sanitised reason only.
 */

/** Exit code the Python helper uses for "try again later" (EX_TEMPFAIL). */
const RETRYABLE_EXIT = 75;

const RETRYABLE_PATTERNS = [
  /non-blocking socket operation/i,
  /WSAEWOULDBLOCK/i,
  /could not fork new process/i,
  /CreateProcess\(\) call failed/i,
  /ECONNREFUSED/i,
  /connection refused/i,
  /EAGAIN/i,
  /resource temporarily unavailable/i,
  /the database system is (starting up|not yet accepting)/i,
  /\b57P03\b/,
  /timeout expired|timed out/i,
  /server closed the connection unexpectedly/i,
];

/** True for a message that describes a passing condition rather than a wrong setup. */
function isRetryableMessage(text) {
  return RETRYABLE_PATTERNS.some(pattern => pattern.test(String(text || "")));
}

/**
 * True when the reason is crash recovery, which is progress rather than a broken database.
 *
 * These are the labels database.py prints, never the driver's own text: "server busy (SQLSTATE
 * 57P03)" is what PostgreSQL answers while it is still starting up, and "server is starting up" is
 * the message pattern behind it. Anything else the helper reports is a real failure.
 */
const RECOVERY_PATTERNS = [/SQLSTATE 57P03\b/i, /\bserver is starting up\b/i];

function isRecoveryMessage(text) {
  return RECOVERY_PATTERNS.some(pattern => pattern.test(String(text || "")));
}

const DEFAULTS = Object.freeze({
  totalTimeoutMs: 240000, // overall deadline for the whole create step
  attemptsPerRound: 8,
  baseDelayMs: 500,
  maxDelayMs: 15000,
  freshRounds: 2, // the whole step is tried again from scratch this many times before giving up
  roundPauseMs: 5000,
});

function backoffDelay(attemptIndex, { baseDelayMs, maxDelayMs }) {
  return Math.min(maxDelayMs, baseDelayMs * 2 ** attemptIndex);
}

/**
 * Run `attempt` until it succeeds, one call at a time.
 *
 * @param {object} io
 * @param {function} io.attempt   async () => { ok, retryable, reason? } (one connection, no parallel probes)
 * @param {function} [io.ensureServer] async () => void, called before each retry so a stopped server is restarted
 * @param {function} io.log       writes one line to database.log (never a secret)
 * @param {function} [io.sleep]
 * @param {function} [io.now]
 * @returns {Promise<{ok: boolean, attempts: number, reason?: string}>}
 */
async function createWithRetry({ attempt, ensureServer = async () => {}, log = () => {}, sleep, now = Date.now, ...tuning }) {
  const options = { ...DEFAULTS, ...tuning };
  const pause = sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + options.totalTimeoutMs;
  let attempts = 0;
  let lastReason = "";

  for (let round = 1; round <= 1 + options.freshRounds; round += 1) {
    if (round > 1) log(`round ${round}: trying the whole create step again`);
    for (let index = 0; index < options.attemptsPerRound; index += 1) {
      attempts += 1;
      let result;
      try {
        result = await attempt();
      } catch (error) {
        result = { ok: false, retryable: isRetryableMessage(error.message), reason: "the attempt could not run" };
      }
      if (result.ok) {
        log(`attempt ${attempts}: ${result.reason || "database ready"}`);
        return { ok: true, attempts };
      }
      lastReason = result.reason || "no reason given";
      log(`attempt ${attempts}: failed (${result.retryable ? "retryable" : "not retryable"}): ${lastReason}`);
      if (!result.retryable) break; // a wrong setup does not heal by waiting; go to a fresh round
      if (now() >= deadline) return { ok: false, attempts, reason: lastReason };
      const wait = backoffDelay(index, options);
      log(`waiting ${wait} ms before the next attempt`);
      await pause(wait);
      try {
        await ensureServer();
      } catch (error) {
        lastReason = "PostgreSQL could not be restarted";
        log(`attempt ${attempts}: ${lastReason}`);
      }
    }
    if (now() >= deadline) break;
    if (round <= options.freshRounds) await pause(options.roundPauseMs);
  }
  return { ok: false, attempts, reason: lastReason };
}

/**
 * The plain-language cause for a failed create, from the helper's sanitised label only
 * (database.py classify() labels, never the raw driver message). Only fixed phrases are
 * shown. A timeout means the server did not answer - for example a server left running
 * from an earlier session that stopped responding - not low memory.
 */
function failureCause(reason) {
  const text = String(reason || "");
  if (/timed out|timeout expired/i.test(text)) {
    return "The local database server did not answer in time. It may have been left running from an earlier session but was no longer responding. ";
  }
  if (/53300|too many connections/i.test(text)) {
    return "The local database server was already fully busy. ";
  }
  if (/WSAEWOULDBLOCK|non-blocking socket|could not fork|CreateProcess|temporarily unavailable|EAGAIN/i.test(text)) {
    return "The computer was too busy to start the local database server. ";
  }
  if (/refused|ECONNREFUSED/i.test(text)) {
    return "The local database server could not be reached. ";
  }
  return "The local database server could not be reached or created. ";
}

/** The sentence shown to the owner when the database still cannot be created. */
function plainFailureMessage(logPath, reason) {
  return (
    "MyTutorOS could not prepare its local database. " +
    failureCause(reason) +
    "Close other programs, wait a minute, then start MyTutorOS again. " +
    `If it keeps happening, send the file ${logPath}.`
  );
}

module.exports = {
  RETRYABLE_EXIT,
  DEFAULTS,
  createWithRetry,
  isRecoveryMessage,
  isRetryableMessage,
  plainFailureMessage,
  failureCause,
  backoffDelay,
};
