const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("modxCreator", {
  open: () => ipcRenderer.invoke("open"),
  create: () => ipcRenderer.invoke("new"),
  load: () => ipcRenderer.invoke("load"),
  save: manifest => ipcRenderer.invoke("save", manifest),
  prompt: () => ipcRenderer.invoke("prompt"),
  githubStatus: () => ipcRenderer.invoke("github-status"),
  githubLogin: () => ipcRenderer.invoke("github-login"),
  runningGame: executable => ipcRenderer.invoke("running-game", executable),
  closeFloating: () => ipcRenderer.invoke("floating-close"),
  stopPreview: () => ipcRenderer.invoke("stop-preview"),
  publish: options => ipcRenderer.invoke("publish", options),
  onProject: listener => { const handler = (_event, data) => listener(data); ipcRenderer.on("project", handler); return () => ipcRenderer.off("project", handler); },
  onGithubProgress: listener => { const handler = (_event, data) => listener(data); ipcRenderer.on("github-progress", handler); return () => ipcRenderer.off("github-progress", handler); },
});
