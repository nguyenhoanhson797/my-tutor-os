/** The launcher's only bridge to the main process. The web app window has no preload. */

const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("desktop", {
  state: () => ipcRenderer.invoke("desktop:state"),
  chooseHome: () => ipcRenderer.invoke("desktop:choose-home"),
  init: options => ipcRenderer.invoke("desktop:init", options),
  start: options => ipcRenderer.invoke("desktop:start", options),
  stop: () => ipcRenderer.invoke("desktop:stop"),
  launcher: () => ipcRenderer.invoke("desktop:launcher"),
  showApp: () => ipcRenderer.invoke("desktop:show-app"),
  openHome: () => ipcRenderer.invoke("desktop:open-home"),
  updateCheck: () => ipcRenderer.invoke("desktop:update-check"),
  setUpdateUrl: url => ipcRenderer.invoke("desktop:set-update-url", { url }),
  signin: {
    get: () => ipcRenderer.invoke("signin:get"),
    save: values => ipcRenderer.invoke("signin:save", values),
    close: () => ipcRenderer.invoke("signin:close"),
  },
  onLog: callback => subscribe("runtime:log", callback),
  onState: callback => subscribe("runtime:state", callback),
  onUpdate: callback => subscribe("update:result", callback),
});
