/** The card's only bridge: one state channel in, one action channel out. */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("updateUI", {
  onState(callback) {
    ipcRenderer.on("update:state", (_event, payload) => callback(payload));
  },
  action(id) {
    ipcRenderer.send("update:action", id);
  },
});
