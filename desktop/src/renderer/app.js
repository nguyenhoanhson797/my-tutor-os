"use strict";

const $ = id => document.getElementById(id);
let state = null;
let busy = false;

function setPill(text, tone) {
  const pill = $("pill");
  pill.textContent = text;
  pill.className = `pill ${tone || "pill-idle"}`;
}

function badge(id, text, tone) {
  const node = $(id);
  node.textContent = text;
  node.className = `badge${tone ? ` ${tone}` : ""}`;
}

function show(node, visible) {
  node.hidden = !visible;
}

function appendLog(line) {
  const log = $("log");
  log.textContent += `${line}\n`;
  log.scrollTop = log.scrollHeight;
  while (log.textContent.split("\n").length > 400) {
    log.textContent = log.textContent.slice(log.textContent.indexOf("\n") + 1);
  }
}

function showError(id, message) {
  const node = $(id);
  node.textContent = message || "";
  show(node, Boolean(message));
}

function render(next) {
  state = next;
  const deviceBackend = next.backend === "device";
  $("version").textContent = `v${next.version}`;
  $("home-path").textContent = next.home || "—";
  $("docker-state").textContent = deviceBackend
    ? next.docker.detail
    : next.docker.available
      ? `Ready (${next.docker.detail || "engine"})`
      : next.docker.detail;
  $("docker-state").style.color = next.docker.available ? "var(--success)" : "var(--danger)";
  $("images-state").textContent = deviceBackend ? "Built" : next.images ? "Installed" : "Not built yet";
  $("images-state").style.color = next.images ? "var(--success)" : "var(--warning)";
  $("runtime-note").textContent = deviceBackend
    ? "Runs the API and Agent against SQLite in this folder. No Docker, PostgreSQL or Redis is needed."
    : "The first start builds the three images and can take several minutes. Later starts reuse them.";
  $("compose-state").textContent = next.compose ? "" : next.composeError || "";
  $("update-url").value = next.updateUrl || "";

  const problems = next.problems || [];
  showError("home-problems", problems.join(" • "));
  show($("setup"), !next.initialized);
  show($("unlock"), next.initialized && next.locked);

  if (!next.initialized) {
    badge("home-badge", "Not created", "warn");
    badge("runtime-badge", "Stopped");
    setPill("Not set up", "pill-idle");
  } else if (next.locked) {
    badge("home-badge", "Locked", "ok");
    badge("runtime-badge", next.running ? "Running" : "Stopped");
    setPill(next.running ? "Running" : "Ready", next.running ? "pill-ready" : "pill-idle");
  } else {
    badge("home-badge", "Ready", "ok");
    badge("runtime-badge", next.running ? "Running" : "Stopped");
    setPill(next.running ? "Running" : "Ready", next.running ? "pill-ready" : "pill-idle");
  }

  if (next.starting) {
    badge("runtime-badge", "Starting", "warn");
    setPill("Starting…", "pill-busy");
  }

  const canStart =
    next.initialized && next.docker.available && !next.running && !next.starting && !busy;
  $("start").disabled = !canStart;
  $("stop").disabled = busy;
  show($("stop"), next.running || next.starting);
  show($("show-app"), next.running);
  $("choose-home").disabled = busy || next.running || next.starting;

  if (next.logs && next.logs.length) {
    $("log").textContent = `${next.logs.join("\n")}\n`;
  }
}

async function refresh() {
  render(await window.desktop.state());
}

async function run(action, errorTarget = "runtime-error") {
  if (busy) return;
  busy = true;
  showError(errorTarget, "");
  render(state);
  try {
    await action();
  } catch (error) {
    showError(errorTarget, error.message || String(error));
  } finally {
    busy = false;
    await refresh();
  }
}

function passphrase() {
  return $("unlock-passphrase").value;
}

$("choose-home").addEventListener("click", () => {
  void run(async () => {
    const next = await window.desktop.chooseHome();
    render(next);
  }, "home-problems");
});

$("open-home").addEventListener("click", () => {
  void window.desktop.openHome();
});

$("create-home").addEventListener("click", () => {
  void run(async () => {
    const first = $("setup-passphrase").value;
    const confirm = $("setup-confirm").value;
    if (first !== confirm) throw new Error("The passphrases do not match.");
    if (first && first.length < 8) throw new Error("Use at least 8 characters.");
    const result = await window.desktop.init({ passphrase: first || null });
    if (!result.ok) throw new Error(result.error);
    render(result.state);
  }, "home-problems");
});

$("start").addEventListener("click", () => {
  void run(async () => {
    const result = await window.desktop.start({ passphrase: passphrase(), build: true });
    if (!result.ok) throw new Error(result.error);
    $("unlock-passphrase").value = "";
    render(result.state);
  });
});

$("stop").addEventListener("click", () => {
  void run(async () => {
    const result = await window.desktop.stop();
    render(result.state);
  });
});

$("show-app").addEventListener("click", () => {
  void window.desktop.showApp();
});

$("save-update-url").addEventListener("click", () => {
  void run(async () => {
    const next = await window.desktop.setUpdateUrl($("update-url").value.trim());
    render(next);
    renderUpdate({ configured: Boolean(next.updateUrl), available: false });
  });
});

$("check-update").addEventListener("click", () => {
  void run(async () => {
    renderUpdate(await window.desktop.updateCheck());
  });
});

function renderUpdate(result) {
  const node = $("update-result");
  node.className = "notice";
  show(node, true);
  if (!result) return;
  if (!result.configured) {
    node.textContent = "No update service is configured yet. Save a URL above.";
    badge("update-badge", "Not configured");
    return;
  }
  if (result.error) {
    node.textContent = result.error;
    node.classList.add("danger");
    badge("update-badge", "Check failed", "bad");
    return;
  }
  if (result.available) {
    node.textContent = `Version ${result.latest} is available (you have ${result.current}). ${result.notes || ""} ${
      result.url || ""
    }`.trim();
    node.classList.add("success");
    badge("update-badge", "Update available", "warn");
    return;
  }
  node.textContent = `You are on the latest version (${result.current || "this build"}).`;
  node.classList.add("success");
  badge("update-badge", "Up to date", "ok");
}

window.desktop.onLog(appendLog);
window.desktop.onState(next => render(next));
window.desktop.onUpdate(result => renderUpdate(result));

void refresh();
