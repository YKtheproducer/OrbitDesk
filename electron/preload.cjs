"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const invoke = (name) => (payload) =>
  ipcRenderer.invoke(`orbit:${name}`, payload);
contextBridge.exposeInMainWorld(
  "orbit",
  Object.freeze({
    snapshot: invoke("snapshot"),
    createProject: invoke("createProject"),
    createAgent: invoke("createAgent"),
    createCodexCrew: invoke("createCodexCrew"),
    updateAgent: invoke("updateAgent"),
    checkEngines: invoke("checkEngines"),
    openEngine: invoke("openEngine"),
    createTask: invoke("createTask"),
    updateTask: invoke("updateTask"),
    runTask: invoke("runTask"),
    stopRun: invoke("stopRun"),
    saveSettings: invoke("saveSettings"),
    chooseDirectory: invoke("chooseDirectory"),
    openProject: invoke("openProject"),
    exportReport: invoke("exportReport"),
    createSession: invoke("createSession"),
    writeSession: invoke("writeSession"),
    resizeSession: invoke("resizeSession"),
    closeSession: invoke("closeSession"),
    prepareWorktree: invoke("prepareWorktree"),
    getTaskDiff: invoke("getTaskDiff"),
    onTerminalData(callback) {
      if (typeof callback !== "function")
        throw new TypeError("Geçersiz dinleyici.");
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("orbit:terminal-data", listener);
      return () => ipcRenderer.removeListener("orbit:terminal-data", listener);
    },
    onChange(callback) {
      if (typeof callback !== "function")
        throw new TypeError("Geçersiz dinleyici.");
      const listener = () => callback();
      ipcRenderer.on("orbit:changed", listener);
      return () => ipcRenderer.removeListener("orbit:changed", listener);
    },
    windowControl(action) {
      if (["minimize", "maximize", "close"].includes(action))
        ipcRenderer.send("orbit:window", action);
    },
  }),
);
