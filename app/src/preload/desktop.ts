import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "../bridge.ts";

const bridge: DesktopBridge = {
  character: () => ipcRenderer.invoke("character"),
  ready: () => ipcRenderer.send("desktop:ready"),
  over: (over) => ipcRenderer.send("desktop:over", over),
  openChat: () => ipcRenderer.send("desktop:open"),
  showMenu: () => ipcRenderer.send("desktop:menu"),
  drag: (grip) => ipcRenderer.send("desktop:drag", grip),
  drop: () => ipcRenderer.send("desktop:drop"),
  answer: (answer) => ipcRenderer.send("desktop:answer", answer),
  onMouse: (listener) => void ipcRenderer.on("mouse", (_, mouse) => listener(mouse)),
  onPart: (listener) => void ipcRenderer.on("part", (_, part) => listener(part)),
  onHush: (listener) => void ipcRenderer.on("hush", () => listener()),
  onWaiting: (listener) => void ipcRenderer.on("waiting", (_, waiting) => listener(waiting)),
  onAside: (listener) => void ipcRenderer.on("aside", (_, aside) => listener(aside)),
};

contextBridge.exposeInMainWorld("desktop", bridge);
