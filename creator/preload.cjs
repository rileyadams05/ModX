const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("modxCreator", {
  load: () => ipcRenderer.invoke("load"),
  save: () => ipcRenderer.invoke("save"),
  handoff: () => ipcRenderer.invoke("handoff"),
  clear: () => ipcRenderer.invoke("clear"),
  runningGame: executable => ipcRenderer.invoke("running-game", executable),
  closeFloating: () => ipcRenderer.invoke("floating-close"),
  stopPreview: () => ipcRenderer.invoke("stop-preview"),
  onProject: listener => { const handler = (_event, data) => listener(data); ipcRenderer.on("project", handler); return () => ipcRenderer.off("project", handler); },
});
