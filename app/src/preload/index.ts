import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../bridge.ts";

const bridge: Bridge = {
  state: () => ipcRenderer.invoke("state"),
  signIn: () => ipcRenderer.invoke("signIn"),
  say: (text) => ipcRenderer.invoke("say", text),
  stop: () => ipcRenderer.invoke("stop"),
  models: () => ipcRenderer.invoke("models"),
  useModel: (model, effort) => ipcRenderer.invoke("useModel", { model, effort }),
  decide: (id, approve) => ipcRenderer.invoke("decide", { id, approve }),
  removeCommand: (name) => ipcRenderer.invoke("removeCommand", name),
  addFolder: () => ipcRenderer.invoke("addFolder"),
  setFolderWrite: (path, write) => ipcRenderer.invoke("setFolderWrite", { path, write }),
  removeFolder: (path) => ipcRenderer.invoke("removeFolder", path),
  onAccess: (listener) => void ipcRenderer.on("access", (_, access) => listener(access)),
  onPiece: (listener) => void ipcRenderer.on("piece", (_, piece) => listener(piece)),
};

contextBridge.exposeInMainWorld("skinwalker", bridge);
