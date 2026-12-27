import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../bridge.ts";

const bridge: Bridge = {
  state: () => ipcRenderer.invoke("state"),
  signIn: () => ipcRenderer.invoke("signIn"),
  say: (text) => ipcRenderer.invoke("say", text),
  stop: () => ipcRenderer.invoke("stop"),
  onPiece: (listener) => void ipcRenderer.on("piece", (_, piece) => listener(piece)),
};

contextBridge.exposeInMainWorld("skinwalker", bridge);
