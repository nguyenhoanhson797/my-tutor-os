/** Sign-in settings window: reads the masked view, saves, and reports what happened. */

const $ = id => document.getElementById(id);
const fields = {
  verifyEmail: $("verify-email"),
  host: $("smtp-host"),
  port: $("smtp-port"),
  username: $("smtp-username"),
  password: $("smtp-password"),
  from: $("smtp-from"),
  clientId: $("google-client-id"),
  clientSecret: $("google-client-secret"),
};

function setStatus(text, tone) {
  const status = $("status");
  status.textContent = text;
  status.style.color =
    tone === "ok" ? "#86efac" : tone === "bad" ? "#fda4af" : tone === "warn" ? "#fcd34d" : "";
}

function showWarnings(list) {
  const box = $("warnings");
  box.replaceChildren(
    ...(list || []).map(text => {
      const note = document.createElement("p");
      note.className = "note warn";
      note.textContent = text;
      return note;
    }),
  );
}

function fill(view) {
  fields.verifyEmail.checked = Boolean(view.verifyEmail);
  fields.host.value = view.smtp.host || "";
  fields.port.value = view.smtp.port || 587;
  fields.username.value = view.smtp.username || "";
  fields.from.value = view.smtp.from || "";
  fields.password.value = "";
  fields.password.placeholder = view.smtp.hasPassword ? "•••••••• stored — leave blank to keep" : "not set";
  fields.clientId.value = view.google.clientId || "";
  fields.clientSecret.value = "";
  fields.clientSecret.placeholder = view.google.hasSecret
    ? "•••••••• stored — leave blank to keep"
    : "not set";
  const redirect = $("redirect-uri");
  if (redirect) redirect.textContent = view.redirectUri || redirect.textContent;
  showWarnings(view.warnings);
  syncEnabled();
}

function smtpOn() {
  return fields.verifyEmail.checked || fields.host.value.trim() !== "";
}

function syncEnabled() {
  const on = smtpOn();
  for (const field of [fields.host, fields.port, fields.username, fields.password, fields.from]) {
    field.disabled = !on;
  }
}

function collect() {
  return {
    verifyEmail: fields.verifyEmail.checked,
    smtp: {
      host: fields.host.value,
      port: fields.port.value,
      username: fields.username.value,
      from: fields.from.value,
      password: fields.password.value,
    },
    google: {
      clientId: fields.clientId.value,
      clientSecret: fields.clientSecret.value,
    },
  };
}

async function save() {
  const button = $("save");
  button.disabled = true;
  setStatus("Saving… The local services restart to pick up the change.", "warn");
  try {
    const result = await window.desktop.signin.save(collect());
    fill(result.view);
    if (result.ok) {
      setStatus(
        result.view.configured
          ? "Saved. The sign-in page now uses these settings."
          : "Saved, but neither email verification nor Google is ready yet; see the notes above.",
        result.view.configured ? "ok" : "warn",
      );
    } else {
      setStatus(`Could not restart the services: ${result.error}`, "bad");
    }
  } catch (error) {
    setStatus(`Could not save: ${error.message}`, "bad");
  } finally {
    button.disabled = false;
  }
}

fields.verifyEmail.addEventListener("change", syncEnabled);
fields.host.addEventListener("input", syncEnabled);
$("save").addEventListener("click", () => void save());
$("close").addEventListener("click", () => window.desktop.signin.close());

void window.desktop.signin.get().then(fill).catch(error => setStatus(error.message, "bad"));
