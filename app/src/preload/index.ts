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
  useVoice: (on) => ipcRenderer.invoke("useVoice", on),
  useMicrophone: (on) => ipcRenderer.invoke("useMicrophone", on),
  hear: (samples) => void ipcRenderer.invoke("hear", samples),
  decide: (id, approve) => ipcRenderer.invoke("decide", { id, approve }),
  removeCommand: (name) => ipcRenderer.invoke("removeCommand", name),
  addFolder: () => ipcRenderer.invoke("addFolder"),
  setFolderWrite: (path, write) => ipcRenderer.invoke("setFolderWrite", { path, write }),
  removeFolder: (path) => ipcRenderer.invoke("removeFolder", path),
  onVoice: (listener) => void ipcRenderer.on("voice", (_, voice) => listener(voice)),
  onMicrophone: (listener) => void ipcRenderer.on("microphone", (_, microphone) => listener(microphone)),
  onHeard: (listener) => void ipcRenderer.on("heard", (_, heard) => listener(heard)),
  onChats: (listener) => void ipcRenderer.on("chats", (_, chats) => listener(chats)),
  onAccess: (listener) => void ipcRenderer.on("access", (_, access) => listener(access)),
  onPart: (listener) => void ipcRenderer.on("part", (_, part) => listener(part)),
  onHush: (listener) => void ipcRenderer.on("hush", () => listener()),
};

contextBridge.exposeInMainWorld("skinwalker", bridge);
