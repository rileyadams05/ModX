const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("modxCreator", {
  load: () => ipcRenderer.invoke("load"),
  save: () => ipcRenderer.invoke("save"),
  handoff: () => ipcRenderer.invoke("handoff"),
  githubStatus: () => ipcRenderer.invoke("github-status"),
  githubLogin: () => ipcRenderer.invoke("github-login"),
  runningGame: executable => ipcRenderer.invoke("running-game", executable),
  closeFloating: () => ipcRenderer.invoke("floating-close"),
  stopPreview: () => ipcRenderer.invoke("stop-preview"),
  publish: () => ipcRenderer.invoke("publish"),
  onProject: listener => { const handler = (_event, data) => listener(data); ipcRenderer.on("project", handler); return () => ipcRenderer.off("project", handler); },
  onGithubProgress: listener => { const handler = (_event, data) => listener(data); ipcRenderer.on("github-progress", handler); return () => ipcRenderer.off("github-progress", handler); },
});
