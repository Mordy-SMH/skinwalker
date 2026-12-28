import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../bridge.ts";

const bridge: Bridge = {
  state: () => ipcRenderer.invoke("state"),
  signIn: () => ipcRenderer.invoke("signIn"),
  say: (text) => ipcRenderer.invoke("say", text),
  stop: () => ipcRenderer.invoke("stop"),
  newChat: () => ipcRenderer.invoke("newChat"),
  openChat: (id) => ipcRenderer.invoke("openChat", id),
  deleteChat: (id) => ipcRenderer.invoke("deleteChat", id),
  renameChat: (id, name) => ipcRenderer.invoke("renameChat", { id, name }),
  models: () => ipcRenderer.invoke("models"),
  useModel: (model, effort) => ipcRenderer.invoke("useModel", { model, effort }),
  limits: () => ipcRenderer.invoke("limits"),
  decide: (id, approve) => ipcRenderer.invoke("decide", { id, approve }),
  removeCommand: (name) => ipcRenderer.invoke("removeCommand", name),
  addFolder: () => ipcRenderer.invoke("addFolder"),
  setFolderWrite: (path, write) => ipcRenderer.invoke("setFolderWrite", { path, write }),
  removeFolder: (path) => ipcRenderer.invoke("removeFolder", path),
  onChats: (listener) => void ipcRenderer.on("chats", (_, chats) => listener(chats)),
  onAccess: (listener) => void ipcRenderer.on("access", (_, access) => listener(access)),
  onPiece: (listener) => void ipcRenderer.on("piece", (_, piece) => listener(piece)),
};

contextBridge.exposeInMainWorld("skinwalker", bridge);
