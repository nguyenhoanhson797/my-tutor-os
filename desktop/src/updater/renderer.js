/** Renders the main process's update state into the card. No network, no logic. */
const title = document.getElementById("title");
const detail = document.getElementById("detail");
const badge = document.getElementById("badge");
const bar = document.getElementById("bar");
const fill = document.getElementById("fill");
const primary = document.getElementById("primary");
const secondary = document.getElementById("secondary");
const link = document.getElementById("link");
const close = document.getElementById("close");

function bind(button, action) {
  button.hidden = !action;
  if (!action) return;
  button.textContent = action.label;
  button.onclick = () => window.updateUI.action(action.id);
}

function render(payload) {
  document.body.dataset.phase = payload.phase;
  title.textContent = payload.title;
  detail.textContent = payload.detail;
  badge.hidden = false;
  bar.className = payload.progress || "none";
  if (payload.progress === "determinate") {
    fill.style.width = `${payload.percent === null ? 0 : payload.percent}%`;
  } else if (payload.progress === "indeterminate") {
    fill.style.width = "40%";
  }
  bind(primary, payload.primary);
  bind(secondary, payload.secondary);
  // "What's new" opens the public release page in the browser, never an in-app notes view.
  link.hidden = !payload.link;
  if (payload.link) {
    link.textContent = payload.link.label;
    link.onclick = () => window.updateUI.action(payload.link.id);
  }
}

close.onclick = () => window.updateUI.action("close");

if (window.updateUI) window.updateUI.onState(render);
